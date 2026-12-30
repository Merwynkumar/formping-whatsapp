import { authenticateAddon } from "@/lib/auth";
import { error, json } from "@/lib/http";
import { isToken, ownerDecide, statusLabel, type OwnerAction, type PayStatus } from "@/lib/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACTIONS: OwnerAction[] = ["confirm", "reject", "reopen"];

/**
 * POST /api/payments/update
 * Headers: x-formping-secret, x-formping-google-token
 * Body: { user_email, token, action: "confirm" | "reject" | "reopen" }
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

  const action = body.action as OwnerAction;
  if (!ACTIONS.includes(action)) return error(400, "invalid_action", "action must be confirm, reject or reopen.");
  if (!isToken(body.token)) return error(400, "invalid_token", "Unknown payment.");

  try {
    const row = await ownerDecide(auth.email, body.token, action);
    if (!row) return error(404, "not_found", "Payment not found.");
    if (row === "locked") {
      return error(409, "gateway_confirmed", "Razorpay confirmed this payment, so it can't be changed here.");
    }
    return json({ ok: true, payment: { ...row, status_label: statusLabel(row.status as PayStatus, row.confirmed_by) } });
  } catch (err) {
    console.error("[formping] payments update error", err);
    return error(500, "server_error", "Could not update the payment.");
  }
}
