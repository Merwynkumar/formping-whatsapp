import { error, json } from "@/lib/http";
import { isToken, normalizeReference } from "@/lib/payments";
import { db } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/pay/<token>   (public: called by the respondent's pay page)
 * Body: { action: "opened" }                 records that the page was opened
 *       { action: "reference", reference }   respondent says they paid
 * Only works while the owner has not confirmed or rejected the payment.
 */
export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!isToken(token)) return error(404, "not_found", "Payment not found.");

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return error(400, "invalid_json", "Request body must be JSON.");
  }

  const { data: row, error: readErr } = await db()
    .from("formping_payments")
    .select("mode, status, opened_at")
    .eq("token", token)
    .maybeSingle();
  if (readErr) {
    console.error("[formping] pay read error", readErr.message);
    return error(500, "server_error", "Please try again.");
  }
  if (!row) return error(404, "not_found", "Payment not found.");
  const now = new Date().toISOString();

  if (body.action === "opened") {
    if (!row.opened_at) {
      const patch: Record<string, string> = { opened_at: now, updated_at: now };
      if (row.status === "sent" || row.status === "send_failed" || row.status === "pending") patch.status = "opened";
      await db().from("formping_payments").update(patch).eq("token", token).is("opened_at", null);
    }
    return json({ ok: true });
  }

  if (body.action === "reference") {
    if (row.status === "confirmed" || row.status === "rejected") {
      return error(409, "closed", "The form owner has already marked this payment.");
    }
    const ref = normalizeReference(body.reference, row.mode);
    if (!ref) {
      return error(400, "invalid_reference", row.mode === "upi"
        ? "The UPI reference (UTR) is the 12-digit number in your UPI app's payment details."
        : "Enter the payment or order ID from your receipt.");
    }
    const { error: upErr } = await db()
      .from("formping_payments")
      .update({ utr: ref, status: "reference_submitted", reference_at: now, updated_at: now })
      .eq("token", token)
      .not("status", "in", "(confirmed,rejected)");
    if (upErr) {
      console.error("[formping] pay reference error", upErr.message);
      return error(500, "server_error", "Please try again.");
    }
    return json({ ok: true });
  }

  return error(400, "invalid_action", "Unknown action.");
}
