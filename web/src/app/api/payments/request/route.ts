import { authenticateAddon } from "@/lib/auth";
import { error, json } from "@/lib/http";
import {
  LINK_MAX_PAISE,
  UPI_MAX_PAISE,
  cleanText,
  formatInr,
  maskPhone,
  newToken,
  normalizePayLink,
  normalizeUpiId,
  payUrl,
  toPaise,
  type PayMode,
} from "@/lib/payments";
import { boolEnv } from "@/lib/env";
import {
  createPaymentLink,
  getConnection,
  ownerPhoneContext,
  respondentPhoneContext,
  type Connection,
} from "@/lib/gateway";
import { seal } from "@/lib/secretbox";
import { db, getStatus, logMessage, refundMessage, reserveMessage } from "@/lib/supabase";
import { normalizePhone, paymentTemplate, sanitizeParam, sendTemplate } from "@/lib/whatsapp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/payments/request
 * Headers: x-formping-secret, x-formping-google-token
 * Body: {
 *   user_email, form_id, form_title, response_id, test?: boolean,
 *   to, default_country_code?, respondent_name?,
 *   mode: "upi" | "link" | "razorpay",
 *   upi_id?, payee_name?,       // upi
 *   link_url?,                  // link
 *   owner_phone?,               // razorpay: optional, for the "payment received" alert
 *   amount?: number | null,     // rupees; optional for both modes
 *   note?: string               // shown in the UPI app, e.g. "Workshop fee"
 * }
 *
 * Creates one payment record per form response (idempotent on retry), then
 * sends the respondent a WhatsApp message with the link to /pay/<token>.
 * Counts as one message toward the owner's monthly quota.
 *
 * mode "razorpay" (Pro): a Razorpay payment link is created with the owner's
 * own connected key, and the payment turns confirmed by itself when paid.
 */
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return error(400, "invalid_json", "Request body must be JSON.");
  }

  const auth = await authenticateAddon(req.headers, body.user_email);
  if (!auth.ok) return error(auth.status, auth.code, auth.message);
  const email = auth.email;

  const mode = body.mode as PayMode;
  if (mode !== "upi" && mode !== "link" && mode !== "razorpay") {
    return error(400, "invalid_mode", "mode must be upi, link or razorpay.");
  }

  const formId = cleanText(body.form_id, 200);
  const responseId = cleanText(body.response_id, 200);
  if (!formId || !responseId) return error(400, "invalid_form", "form_id and response_id are required.");
  const formTitle = cleanText(body.form_title, 300) || "your form";
  const isTest = body.test === true;

  let upiId: string | null = null;
  let payeeName: string | null = null;
  let linkUrl: string | null = null;
  if (mode === "upi") {
    upiId = normalizeUpiId(body.upi_id);
    if (!upiId) return error(400, "invalid_upi", "UPI ID looks invalid. It should look like name@bank.");
    payeeName = cleanText(body.payee_name, 100);
    if (!payeeName) return error(400, "invalid_payee", "Add the name the payment goes to.");
  } else if (mode === "link") {
    linkUrl = normalizePayLink(body.link_url);
    if (!linkUrl) return error(400, "invalid_link", "Payment link must be a full https:// link.");
  }

  const amount = toPaise(body.amount, mode === "upi" ? UPI_MAX_PAISE : LINK_MAX_PAISE);
  if (mode === "razorpay" && !amount) {
    return error(400, "amount_required", "Razorpay payments need an amount of at least ₹1.");
  }
  if (amount === undefined) {
    return error(400, "invalid_amount", mode === "upi"
      ? "Amount must be between ₹1 and ₹1,00,000 for UPI."
      : "Amount must be a positive number.");
  }
  const note = cleanText(body.note, 80) || null;

  const to = normalizePhone(body.to, body.default_country_code);
  if (!to) {
    return error(400, "invalid_phone", "Respondent phone number is not valid. Include the country code, e.g. +919876543210.");
  }
  const respondentName = cleanText(body.respondent_name, 80) || "there";

  // 1. One record per response. A retry of the same response reuses it.
  const { data: existing, error: findErr } = await db()
    .from("formping_payments")
    .select("token, status, owner_email, gateway_link_id")
    .eq("form_id", formId)
    .eq("response_id", responseId)
    .maybeSingle();
  if (findErr) {
    console.error("[formping] payments find error", findErr.message);
    return error(500, "server_error", "Could not create the payment request.");
  }
  if (existing && existing.owner_email !== email) {
    return error(409, "conflict", "This response already has a payment request.");
  }
  if (existing && existing.status !== "pending" && existing.status !== "send_failed") {
    return json({ ok: true, token: existing.token, status: existing.status, pay_url: payUrl(existing.token, new URL(req.url).origin), duplicate: true });
  }

  // Payments are on every plan unless PAYMENTS_PRO_ONLY=true.
  if (boolEnv("PAYMENTS_PRO_ONLY", false)) {
    const status = await getStatus(email).catch(() => null);
    if (!status || status.plan !== "pro") {
      return error(402, "pro_required", "Collecting payments is a Pro feature.");
    }
  }

  // Razorpay auto-confirm is Pro only and needs a connected account.
  let conn: Connection | null = null;
  if (mode === "razorpay") {
    const status = await getStatus(email).catch(() => null);
    if (!status || status.plan !== "pro") {
      return error(402, "pro_required", "Razorpay auto-confirm is a Pro feature.");
    }
    conn = await getConnection(email).catch(() => null);
    if (!conn) return error(409, "razorpay_not_connected", "Connect your Razorpay account first.");
  }
  const ownerPhone = mode === "razorpay" ? normalizePhone(body.owner_phone, body.default_country_code) : null;

  // Make sure the owner exists (reserveMessage creates the user row) and has quota.
  let usage;
  try {
    usage = await reserveMessage(email);
  } catch (err) {
    console.error("[formping] payments reserve error", err);
    return error(500, "server_error", "Could not create the payment request.");
  }
  const { spec, dedicated } = paymentTemplate();
  if (!usage.allowed) {
    await logMessage({ user_email: email, recipient_phone: to, template_used: spec.name, status: "quota_exceeded" });
    return error(402, "quota_exceeded", `Monthly limit of ${usage.monthly_limit} messages reached.`, {
      usage: { plan: usage.plan, messages_used: usage.messages_used, monthly_limit: usage.monthly_limit },
    });
  }

  const token = existing?.token ?? newToken();
  const record = {
    token,
    owner_email: email,
    form_id: formId,
    form_title: formTitle,
    response_id: responseId,
    is_test: isTest,
    mode,
    upi_id: upiId,
    payee_name: payeeName,
    link_url: linkUrl,
    amount_paise: amount,
    note,
    respondent_label: respondentName === "there" ? null : respondentName,
    respondent_phone: maskPhone(to),
    status: "pending" as const,
    error: null,
    updated_at: new Date().toISOString(),
    ...(mode === "razorpay"
      ? {
          respondent_phone_enc: seal(to, respondentPhoneContext(token)),
          owner_phone_enc: ownerPhone ? seal(ownerPhone, ownerPhoneContext(token)) : null,
        }
      : {}),
  };
  const { error: upsertErr } = await db()
    .from("formping_payments")
    .upsert(record, { onConflict: "form_id,response_id" });
  if (upsertErr) {
    await refundMessage(email);
    console.error("[formping] payments upsert error", upsertErr.message);
    return error(500, "server_error", "Could not create the payment request.");
  }

  const link = payUrl(token, new URL(req.url).origin);

  // 1b. Razorpay: one payment link per response, made with the owner's key.
  if (conn && !existing?.gateway_link_id) {
    const created = await createPaymentLink(conn, {
      token,
      amountPaise: amount as number,
      description: [formTitle, note].filter(Boolean).join(" · "),
      customerName: respondentName === "there" ? null : respondentName,
      customerPhone: to,
      callbackUrl: `${link}/return`,
    });
    if (!created.ok) {
      await refundMessage(email);
      const msg = created.status === 401
        ? "Razorpay did not accept your saved key. Connect Razorpay again in ResponsePing."
        : `Razorpay could not create the payment link: ${created.message}`;
      await db()
        .from("formping_payments")
        .update({ status: "send_failed", error: msg.slice(0, 500), updated_at: new Date().toISOString() })
        .eq("token", token);
      return error(502, "razorpay_failed", msg, { retryable: created.status === 0 || created.status >= 500, token });
    }
    await db()
      .from("formping_payments")
      .update({ gateway_link_id: created.data.id, gateway_link_url: created.data.short_url })
      .eq("token", token);
  }

  // 2. WhatsApp message to the respondent.
  const amountText = amount ? formatInr(amount) : "your order";
  const params = dedicated
    ? [respondentName, formTitle, amountText].map((p) => sanitizeParam(p))
    : [
        respondentName,
        formTitle,
        `Please pay ${amountText}${note ? ` for ${note}` : ""} here: ${link} . The money goes directly to the form owner.`,
      ].map((p) => sanitizeParam(p));

  const result = await sendTemplate(to, spec, params, dedicated ? token : undefined);
  const now = new Date().toISOString();
  if (!result.ok) {
    await refundMessage(email);
    await logMessage({ user_email: email, recipient_phone: to, template_used: spec.name, status: "failed", error: result.error });
    await db()
      .from("formping_payments")
      .update({ status: "send_failed", error: (result.error ?? "").slice(0, 500), updated_at: now })
      .eq("token", token);
    return error(502, "send_failed", result.error ?? "WhatsApp send failed.", { retryable: !!result.retryable, token });
  }

  await logMessage({
    user_email: email,
    recipient_phone: to,
    template_used: spec.name,
    status: "sent",
    meta_message_id: result.messageId,
  });
  await db()
    .from("formping_payments")
    .update({ status: "sent", meta_message_id: result.messageId ?? null, updated_at: now })
    .eq("token", token);

  return json({
    ok: true,
    token,
    status: "sent",
    pay_url: link,
    usage: { plan: usage.plan, messages_used: usage.messages_used, monthly_limit: usage.monthly_limit },
  });
}
