import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { db, logMessage, refundMessage, reserveMessage } from "./supabase";
import { open, seal } from "./secretbox";
import { formatInr } from "./payments";
import { optionalEnv } from "./env";
import { sanitizeParam, sendTemplate, templateFor, type TemplateSpec } from "./whatsapp";

/**
 * Payments v2: Razorpay auto-confirm (Pro).
 *
 * The form owner connects their OWN Razorpay account by pasting an API key
 * pair. For each response we create a Razorpay payment link with that key,
 * so money goes straight to the owner. A payment turns "confirmed" by itself
 * when Razorpay says the link is paid, through any of:
 *   1. the payer's return redirect (signature checked with the key secret),
 *   2. the owner's optional webhook (signature checked with its own secret),
 *   3. a status check when the owner opens their list or the payer reopens
 *      the pay page.
 * The first one to see it sends the respondent a WhatsApp receipt.
 */

const API = "https://api.razorpay.com/v1";
const KEY_ID_RE = /^rzp_(test|live)_[A-Za-z0-9]{6,40}$/;

export interface Connection {
  owner_email: string;
  key_id: string;
  key_mode: "test" | "live";
  key_secret_enc: string;
  webhook_id: string;
  webhook_secret_enc: string;
  webhook_seen_at: string | null;
  connected_at: string;
  last_verified_at: string;
}

/** What the owner may see about their connection. Never the secrets. */
export interface ConnectionInfo {
  connected: boolean;
  key_id_hint?: string;
  key_mode?: "test" | "live";
  connected_at?: string;
  webhook_seen_at?: string | null;
}

const secretContext = (email: string) => `rzp-key-secret:${email}`;
const webhookContext = (email: string) => `rzp-webhook-secret:${email}`;
export const respondentPhoneContext = (token: string) => `respondent-phone:${token}`;
export const ownerPhoneContext = (token: string) => `owner-phone:${token}`;

export function normalizeKeyId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return KEY_ID_RE.test(v) ? v : null;
}

export function normalizeKeySecret(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return /^[A-Za-z0-9]{12,64}$/.test(v) ? v : null;
}

export function keyHint(keyId: string): string {
  return `${keyId.slice(0, 9)}…${keyId.slice(-4)}`;
}

export function toInfo(c: Connection | null): ConnectionInfo {
  if (!c) return { connected: false };
  return {
    connected: true,
    key_id_hint: keyHint(c.key_id),
    key_mode: c.key_mode,
    connected_at: c.connected_at,
    webhook_seen_at: c.webhook_seen_at,
  };
}

export async function getConnection(email: string): Promise<Connection | null> {
  const { data, error } = await db()
    .from("formping_gateway_connections")
    .select("*")
    .eq("owner_email", email)
    .maybeSingle();
  if (error) throw new Error(`load connection failed: ${error.message}`);
  return (data as Connection | null) ?? null;
}

export async function getConnectionByWebhookId(webhookId: string): Promise<Connection | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(webhookId)) return null;
  const { data, error } = await db()
    .from("formping_gateway_connections")
    .select("*")
    .eq("webhook_id", webhookId)
    .maybeSingle();
  if (error) throw new Error(`load connection failed: ${error.message}`);
  return (data as Connection | null) ?? null;
}

export function webhookSecretOf(c: Connection): string | null {
  return open(c.webhook_secret_enc, webhookContext(c.owner_email));
}

function authOf(c: Connection): string {
  const secret = open(c.key_secret_enc, secretContext(c.owner_email));
  if (!secret) throw new Error("Stored Razorpay key could not be read. Please connect Razorpay again.");
  return "Basic " + Buffer.from(`${c.key_id}:${secret}`).toString("base64");
}

type RzpResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string };

async function rzp<T>(auth: string, method: "GET" | "POST", path: string, body?: unknown): Promise<RzpResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: auth, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: { description?: string } };
    if (!res.ok) {
      return { ok: false, status: res.status, message: data.error?.description ?? `Razorpay HTTP ${res.status}` };
    }
    return { ok: true, data };
  } catch (err) {
    return { ok: false, status: 0, message: `Razorpay request failed: ${(err as Error).message}` };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks a key pair with one harmless read, then saves it encrypted.
 * Keeps the webhook id and secret when the owner reconnects, so a webhook
 * they already set up in Razorpay keeps working.
 */
export async function connectRazorpay(
  email: string,
  keyId: string,
  keySecret: string,
): Promise<{ ok: true; info: ConnectionInfo } | { ok: false; code: string; message: string }> {
  const auth = "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const check = await rzp<{ count?: number }>(auth, "GET", "/payment_links?count=1");
  if (!check.ok) {
    if (check.status === 401) {
      return { ok: false, code: "invalid_keys", message: "Razorpay did not accept this Key ID and Key Secret." };
    }
    return { ok: false, code: "razorpay_unavailable", message: `Could not check the keys: ${check.message}` };
  }

  // The owner row must exist for the foreign key.
  const { error: userErr } = await db()
    .from("formping_users")
    .upsert({ email }, { onConflict: "email", ignoreDuplicates: true });
  if (userErr) throw new Error(`user upsert failed: ${userErr.message}`);

  const existing = await getConnection(email);
  const webhookSecret = (existing && webhookSecretOf(existing)) || randomBytes(24).toString("base64url");
  const now = new Date().toISOString();
  const row = {
    owner_email: email,
    provider: "razorpay",
    key_id: keyId,
    key_mode: keyId.startsWith("rzp_live_") ? "live" : "test",
    key_secret_enc: seal(keySecret, secretContext(email)),
    webhook_id: existing?.webhook_id ?? randomBytes(18).toString("base64url"),
    webhook_secret_enc: seal(webhookSecret, webhookContext(email)),
    webhook_seen_at: existing?.webhook_seen_at ?? null,
    connected_at: existing?.connected_at ?? now,
    last_verified_at: now,
    updated_at: now,
  };
  const { data, error } = await db()
    .from("formping_gateway_connections")
    .upsert(row, { onConflict: "owner_email" })
    .select("*")
    .single();
  if (error) throw new Error(`save connection failed: ${error.message}`);
  return { ok: true, info: toInfo(data as Connection) };
}

export async function disconnectRazorpay(email: string): Promise<void> {
  const { error } = await db().from("formping_gateway_connections").delete().eq("owner_email", email);
  if (error) throw new Error(`disconnect failed: ${error.message}`);
}

// -----------------------------------------------------------------------------
// Payment links
// -----------------------------------------------------------------------------

export interface PaymentLink {
  id: string;
  short_url: string;
  status: "created" | "partially_paid" | "paid" | "expired" | "cancelled" | string;
  reference_id?: string;
  amount?: number;
  amount_paid?: number;
  payments?: { payment_id: string; status: string; amount: number }[] | null;
}

export async function createPaymentLink(
  c: Connection,
  p: {
    token: string;
    amountPaise: number;
    description: string;
    customerName?: string | null;
    customerPhone?: string | null; // digits, E.164 without +
    callbackUrl: string;
  },
): Promise<RzpResult<PaymentLink>> {
  const auth = authOf(c);
  const body = {
    amount: p.amountPaise,
    currency: "INR",
    accept_partial: false,
    reference_id: p.token,
    description: p.description.slice(0, 2000),
    customer: {
      ...(p.customerName ? { name: p.customerName.slice(0, 80) } : {}),
      ...(p.customerPhone ? { contact: `+${p.customerPhone}` } : {}),
    },
    // WhatsApp delivers the link; don't make Razorpay send its own SMS/email.
    notify: { sms: false, email: false },
    reminder_enable: false,
    notes: { app: "responseping", token: p.token },
    callback_url: p.callbackUrl,
    callback_method: "get",
  };
  const created = await rzp<PaymentLink>(auth, "POST", "/payment_links", body);
  if (created.ok) return created;

  // A retry after a timeout: the link may already exist for this reference.
  if (created.status === 400 && /reference/i.test(created.message)) {
    const found = await rzp<{ payment_links?: PaymentLink[] }>(
      auth,
      "GET",
      `/payment_links?reference_id=${encodeURIComponent(p.token)}`,
    );
    const link = found.ok ? found.data.payment_links?.[0] : undefined;
    if (link?.id) return { ok: true, data: link };
  }
  return created;
}

export async function fetchPaymentLink(c: Connection, linkId: string): Promise<RzpResult<PaymentLink>> {
  if (!/^plink_[A-Za-z0-9]{6,40}$/.test(linkId)) return { ok: false, status: 400, message: "bad link id" };
  return rzp<PaymentLink>(authOf(c), "GET", `/payment_links/${linkId}`);
}

/** Captured payment id of a paid link, if any. */
export function paidPaymentId(link: PaymentLink): string | null {
  if (link.status !== "paid") return null;
  const p = (link.payments ?? []).find((x) => x.status === "captured") ?? (link.payments ?? [])[0];
  return p?.payment_id ?? "paid";
}

// -----------------------------------------------------------------------------
// Signatures
// -----------------------------------------------------------------------------

function safeHexEqual(expectedHex: string, given: string | null | undefined): boolean {
  if (!given) return false;
  const a = Buffer.from(expectedHex, "utf8");
  const b = Buffer.from(given.trim(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Return redirect: HMAC(link_id|reference_id|status|payment_id) with the key secret. */
export function verifyCallback(
  c: Connection,
  q: { linkId: string; referenceId: string; status: string; paymentId: string; signature: string | null },
): boolean {
  const secret = open(c.key_secret_enc, secretContext(c.owner_email));
  if (!secret) return false;
  const payload = `${q.linkId}|${q.referenceId}|${q.status}|${q.paymentId}`;
  return safeHexEqual(createHmac("sha256", secret).update(payload).digest("hex"), q.signature);
}

/** Webhook: HMAC of the exact raw body with the owner's webhook secret. */
export function verifyOwnerWebhook(c: Connection, rawBody: string, signature: string | null): boolean {
  const secret = webhookSecretOf(c);
  if (!secret) return false;
  return safeHexEqual(createHmac("sha256", secret).update(rawBody, "utf8").digest("hex"), signature);
}

// -----------------------------------------------------------------------------
// Marking paid + receipt
// -----------------------------------------------------------------------------

interface PaidRow {
  token: string;
  owner_email: string;
  form_title: string;
  amount_paise: number | null;
  respondent_label: string | null;
  respondent_phone_enc: string | null;
  owner_phone_enc: string | null;
  is_test: boolean;
}

/**
 * Marks a Razorpay payment paid. Only the first caller wins the update, so
 * the receipt goes out once even when the redirect, webhook and a status
 * check all arrive together.
 */
export async function markGatewayPaid(token: string, ownerEmail: string, paymentId: string): Promise<boolean> {
  const now = new Date().toISOString();
  const { data, error } = await db()
    .from("formping_payments")
    .update({
      status: "confirmed",
      confirmed_by: "gateway",
      gateway_payment_id: paymentId.slice(0, 64),
      paid_at: now,
      decided_at: now,
      gateway_checked_at: now,
      updated_at: now,
    })
    .eq("token", token)
    .eq("owner_email", ownerEmail)
    .eq("mode", "razorpay")
    .is("paid_at", null)
    .select("token, owner_email, form_title, amount_paise, respondent_label, respondent_phone_enc, owner_phone_enc, is_test")
    .maybeSingle();
  if (error) throw new Error(`mark paid failed: ${error.message}`);
  if (!data) return false;
  await sendReceipts(data as PaidRow, paymentId).catch((err) => console.error("[formping] receipt error", err));
  return true;
}

/**
 * Receipt template (Meta UTILITY), set META_TEMPLATE_RECEIPT once approved:
 *   responseping_payment_receipt, 4 body params:
 *   "Hi {{1}}, we received your payment of {{2}} for {{3}}. Payment ID: {{4}}.
 *    Thank you!"  Footer: "Sent via ResponsePing on behalf of the form owner"
 * Until then the approved auto-reply template carries the same words.
 */
export function receiptTemplate(): { spec: TemplateSpec; dedicated: boolean } {
  const name = optionalEnv("META_TEMPLATE_RECEIPT");
  if (name) {
    return {
      dedicated: true,
      spec: {
        name,
        language: optionalEnv("META_TEMPLATE_RECEIPT_LANGUAGE", optionalEnv("META_TEMPLATE_LANGUAGE", "en")),
        paramCount: 4,
      },
    };
  }
  return { dedicated: false, spec: templateFor("customer") };
}

async function sendReceipts(row: PaidRow, paymentId: string): Promise<void> {
  const amount = formatInr(row.amount_paise) || "your payment";
  const name = row.respondent_label || "there";
  const update: Record<string, unknown> = { respondent_phone_enc: null, owner_phone_enc: null };

  // 1. Receipt to the respondent.
  const to = open(row.respondent_phone_enc, respondentPhoneContext(row.token));
  if (!to) {
    update.receipt_status = "skipped_no_phone";
  } else {
    const usage = await reserveMessage(row.owner_email);
    const { spec, dedicated } = receiptTemplate();
    if (!usage.allowed) {
      update.receipt_status = "skipped_quota";
      await logMessage({ user_email: row.owner_email, recipient_phone: to, template_used: spec.name, status: "quota_exceeded" });
    } else {
      const params = (dedicated
        ? [name, amount, row.form_title, paymentId]
        : [name, row.form_title, `We received your payment of ${amount}. Payment ID: ${paymentId}. Thank you!`]
      ).map((p) => sanitizeParam(p));
      const res = await sendTemplate(to, spec, params);
      if (res.ok) {
        update.receipt_status = "sent";
        update.receipt_message_id = res.messageId ?? null;
        await logMessage({ user_email: row.owner_email, recipient_phone: to, template_used: spec.name, status: "sent", meta_message_id: res.messageId });
      } else {
        update.receipt_status = "failed";
        await refundMessage(row.owner_email);
        await logMessage({ user_email: row.owner_email, recipient_phone: to, template_used: spec.name, status: "failed", error: res.error });
      }
    }
  }

  // 2. Alert to the owner, when they gave their number (never on test links,
  //    where the owner is also the payer).
  const ownerTo = open(row.owner_phone_enc, ownerPhoneContext(row.token));
  if (ownerTo && !row.is_test) {
    const usage = await reserveMessage(row.owner_email);
    const spec = templateFor("owner");
    if (usage.allowed) {
      const details = `Payment received: ${amount} from ${name === "there" ? "a respondent" : name}. Razorpay payment ID ${paymentId}.`;
      const res = await sendTemplate(ownerTo, spec, [row.form_title, details].map((p) => sanitizeParam(p)));
      if (!res.ok) await refundMessage(row.owner_email);
      await logMessage({
        user_email: row.owner_email,
        recipient_phone: ownerTo,
        template_used: spec.name,
        status: res.ok ? "sent" : "failed",
        meta_message_id: res.messageId,
        error: res.error,
      });
    }
  }

  await db().from("formping_payments").update(update).eq("token", row.token);
}

/**
 * Asks Razorpay about open links and marks the paid ones. Used when the owner
 * opens their list and when the payer reopens the pay page. Each link is
 * checked at most once a minute.
 */
export async function refreshOpenLinks(
  ownerEmail: string,
  rows: { token: string; mode?: string; status?: string; gateway_link_id?: string | null; gateway_checked_at?: string | null; created_at?: string }[],
  limit = 10,
): Promise<number> {
  const cutoff = Date.now() - 60_000;
  const maxAge = Date.now() - 45 * 24 * 3600 * 1000;
  const due = rows
    .filter(
      (r) =>
        r.mode === "razorpay" &&
        r.gateway_link_id &&
        r.status !== "confirmed" &&
        (!r.gateway_checked_at || Date.parse(r.gateway_checked_at) < cutoff) &&
        (!r.created_at || Date.parse(r.created_at) > maxAge),
    )
    .slice(0, limit);
  if (!due.length) return 0;

  const conn = await getConnection(ownerEmail);
  if (!conn) return 0;

  let marked = 0;
  await Promise.all(
    due.map(async (r) => {
      const res = await fetchPaymentLink(conn, r.gateway_link_id as string);
      await db()
        .from("formping_payments")
        .update({ gateway_checked_at: new Date().toISOString() })
        .eq("token", r.token);
      if (!res.ok) return;
      const pid = paidPaymentId(res.data);
      if (pid && (await markGatewayPaid(r.token, ownerEmail, pid))) marked++;
    }),
  );
  return marked;
}
