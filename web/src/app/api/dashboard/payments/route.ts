import { error, json } from "@/lib/http";
import { isToken, ownerDecide, statusLabel, verifyDashboard, type OwnerAction, type PayStatus } from "@/lib/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACTIONS: OwnerAction[] = ["confirm", "reject", "reopen"];

/**
 * POST /api/dashboard/payments  (owner's payments page on the website)
 * Body: { t: signed dashboard token, token: payment token, action }
 */
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return error(400, "invalid_json", "Request body must be JSON.");
  }
  const email = verifyDashboard(body.t);
  if (!email) return error(401, "expired", "This link has expired. Open payments again from the add-on.");
  const action = body.action as OwnerAction;
  if (!ACTIONS.includes(action) || !isToken(body.token)) return error(400, "invalid", "Invalid request.");

  try {
    const row = await ownerDecide(email, body.token, action);
    if (!row) return error(404, "not_found", "Payment not found.");
    if (row === "locked") {
      return error(409, "gateway_confirmed", "Razorpay confirmed this payment, so it can't be changed here.");
    }
    return json({ ok: true, payment: { ...row, status_label: statusLabel(row.status as PayStatus, row.confirmed_by) } });
  } catch (err) {
    console.error("[formping] dashboard update error", err);
    return error(500, "server_error", "Could not update the payment.");
  }
}
