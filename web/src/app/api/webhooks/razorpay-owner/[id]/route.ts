import { error, json } from "@/lib/http";
import { getConnectionByWebhookId, markGatewayPaid, verifyOwnerWebhook } from "@/lib/gateway";
import { isToken } from "@/lib/payments";
import { db } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/webhooks/razorpay-owner/<webhook id>
 * Optional webhook a form owner adds in THEIR Razorpay dashboard
 * (Accounts & Settings -> Webhooks), event payment_link.paid, with the
 * secret shown on responseping.com/connect/razorpay. Makes payments turn
 * Paid instantly even when the payer never returns to the pay page.
 *
 * Separate from /api/webhooks/razorpay, which handles ResponsePing's own
 * Pro subscriptions.
 */

interface LinkEvent {
  event?: string;
  payload?: {
    payment_link?: { entity?: { id?: string; reference_id?: string; status?: string; notes?: Record<string, string> | unknown[] } };
    payment?: { entity?: { id?: string; status?: string } };
  };
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const raw = await req.text();

  const conn = await getConnectionByWebhookId(id).catch(() => null);
  // Same answer for unknown id and bad signature, so ids can't be probed.
  if (!conn || !verifyOwnerWebhook(conn, raw, req.headers.get("x-razorpay-signature"))) {
    return error(400, "invalid_signature", "Signature verification failed.");
  }

  let evt: LinkEvent;
  try {
    evt = JSON.parse(raw) as LinkEvent;
  } catch {
    return error(400, "invalid_json", "Body is not JSON.");
  }

  await db()
    .from("formping_gateway_connections")
    .update({ webhook_seen_at: new Date().toISOString() })
    .eq("owner_email", conn.owner_email);

  if (evt.event !== "payment_link.paid") return json({ ok: true, ignored: `event ${evt.event ?? "unknown"}` });

  const link = evt.payload?.payment_link?.entity;
  const notes = link && !Array.isArray(link.notes) ? (link.notes as Record<string, string>) : {};
  const token = link?.reference_id;
  if (!link?.id || notes.app !== "responseping" || !isToken(token)) {
    return json({ ok: true, ignored: "not a ResponsePing payment link" });
  }

  // The link must be the one we made for this owner's payment.
  const { data: row, error: readErr } = await db()
    .from("formping_payments")
    .select("token, owner_email, gateway_link_id")
    .eq("token", token)
    .maybeSingle();
  if (readErr) return error(500, "db_error", "Please retry.");
  if (!row || row.owner_email !== conn.owner_email || row.gateway_link_id !== link.id) {
    return json({ ok: true, ignored: "unknown payment link" });
  }

  try {
    const paymentId = evt.payload?.payment?.entity?.id ?? "paid";
    const marked = await markGatewayPaid(token, conn.owner_email, paymentId);
    return json({ ok: true, marked });
  } catch (err) {
    console.error("[formping] owner webhook error", err);
    return error(500, "processing_failed", "Please retry.");
  }
}
