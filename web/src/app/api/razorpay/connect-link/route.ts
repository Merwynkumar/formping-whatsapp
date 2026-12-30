import { authenticateAddon } from "@/lib/auth";
import { getConnection, toInfo } from "@/lib/gateway";
import { error, json } from "@/lib/http";
import { payBase, signConnect } from "@/lib/payments";
import { getStatus } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/razorpay/connect-link?email=...
 * Headers: x-formping-secret, x-formping-google-token
 * The owner's Razorpay connection (never the keys), whether they are on Pro,
 * and a 30-minute signed link to responseping.com/connect/razorpay.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const auth = await authenticateAddon(req.headers, url.searchParams.get("email"));
  if (!auth.ok) return error(auth.status, auth.code, auth.message);
  try {
    const [conn, status] = await Promise.all([getConnection(auth.email), getStatus(auth.email).catch(() => null)]);
    return json({
      ok: true,
      pro: status?.plan === "pro",
      connection: toInfo(conn),
      connect_url: `${payBase(url.origin)}/connect/razorpay?t=${encodeURIComponent(signConnect(auth.email))}`,
    });
  } catch (err) {
    console.error("[formping] connect-link error", err);
    return error(500, "server_error", "Could not load your Razorpay connection.");
  }
}
