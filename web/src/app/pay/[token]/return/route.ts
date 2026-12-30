import { NextResponse } from "next/server";
import { fetchPaymentLink, getConnection, markGatewayPaid, paidPaymentId, verifyCallback } from "@/lib/gateway";
import { isToken, payBase } from "@/lib/payments";
import { db } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /pay/<token>/return  (Razorpay sends the payer here after paying)
 * Query: razorpay_payment_id, razorpay_payment_link_id,
 *        razorpay_payment_link_reference_id, razorpay_payment_link_status,
 *        razorpay_signature
 *
 * The signature is checked with the owner's key secret. If it is missing or
 * doesn't match, we ask Razorpay directly instead. Either way the payer lands
 * back on the pay page, which shows the result.
 */
export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const url = new URL(req.url);
  const back = NextResponse.redirect(`${payBase(url.origin)}/pay/${isToken(token) ? token : ""}`, 303);
  back.headers.set("Cache-Control", "no-store");
  back.headers.set("Referrer-Policy", "no-referrer");
  if (!isToken(token)) return back;

  try {
    const { data: row } = await db()
      .from("formping_payments")
      .select("token, owner_email, mode, gateway_link_id, paid_at")
      .eq("token", token)
      .maybeSingle();
    if (!row || row.mode !== "razorpay" || !row.gateway_link_id || row.paid_at) return back;
    const conn = await getConnection(row.owner_email);
    if (!conn) return back;

    const q = url.searchParams;
    const linkId = q.get("razorpay_payment_link_id") ?? "";
    const paymentId = q.get("razorpay_payment_id") ?? "";
    const status = q.get("razorpay_payment_link_status") ?? "";
    const signed =
      linkId === row.gateway_link_id &&
      q.get("razorpay_payment_link_reference_id") === token &&
      /^pay_[A-Za-z0-9]{6,40}$/.test(paymentId) &&
      verifyCallback(conn, {
        linkId,
        referenceId: token,
        status,
        paymentId,
        signature: q.get("razorpay_signature"),
      });

    if (signed && status === "paid") {
      await markGatewayPaid(token, row.owner_email, paymentId);
      return back;
    }
    // Not signed or not paid yet: ask Razorpay.
    const link = await fetchPaymentLink(conn, row.gateway_link_id);
    if (link.ok) {
      const pid = paidPaymentId(link.data);
      if (pid) await markGatewayPaid(token, row.owner_email, pid);
    }
    await db().from("formping_payments").update({ gateway_checked_at: new Date().toISOString() }).eq("token", token);
  } catch (err) {
    console.error("[formping] razorpay return error", err);
  }
  return back;
}
