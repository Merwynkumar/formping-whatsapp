import { disconnectRazorpay } from "@/lib/gateway";
import { error, json } from "@/lib/http";
import { verifyConnect } from "@/lib/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/razorpay/disconnect  Body: { t }  Deletes the stored keys. */
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return error(400, "invalid_json", "Request body must be JSON.");
  }
  const email = verifyConnect(body.t);
  if (!email) return error(401, "link_expired", "This page has expired. Open it again from the ResponsePing sidebar.");
  try {
    await disconnectRazorpay(email);
    return json({ ok: true });
  } catch (err) {
    console.error("[formping] razorpay disconnect error", err);
    return error(500, "server_error", "Could not disconnect. Please try again.");
  }
}
