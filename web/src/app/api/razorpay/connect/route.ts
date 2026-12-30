import { connectRazorpay, normalizeKeyId, normalizeKeySecret } from "@/lib/gateway";
import { error, json } from "@/lib/http";
import { verifyConnect } from "@/lib/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/razorpay/connect   (from responseping.com/connect/razorpay)
 * Body: { t: signed connect token, key_id, key_secret }
 * Checks the keys with Razorpay, then stores the secret encrypted.
 */
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return error(400, "invalid_json", "Request body must be JSON.");
  }
  const email = verifyConnect(body.t);
  if (!email) return error(401, "link_expired", "This page has expired. Open it again from the ResponsePing sidebar.");

  const keyId = normalizeKeyId(body.key_id);
  if (!keyId) return error(400, "invalid_key_id", "The Key ID starts with rzp_live_ or rzp_test_.");
  const keySecret = normalizeKeySecret(body.key_secret);
  if (!keySecret) return error(400, "invalid_key_secret", "Paste the Key Secret exactly as Razorpay showed it.");

  try {
    const res = await connectRazorpay(email, keyId, keySecret);
    if (!res.ok) return error(400, res.code, res.message);
    return json({ ok: true, connection: res.info });
  } catch (err) {
    console.error("[formping] razorpay connect error", err);
    return error(500, "server_error", "Could not save the connection. Please try again.");
  }
}
