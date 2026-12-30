import { authenticateAddon } from "@/lib/auth";
import { error, json } from "@/lib/http";
import { refreshOpenLinks } from "@/lib/gateway";
import { cleanText, listOwnerPayments, payBase, signDashboard, statusLabel, type PayStatus } from "@/lib/payments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/payments/list?email=...&form_id=...
 * Headers: x-formping-secret, x-formping-google-token
 * Recent payment requests for one form, plus a signed link to the
 * owner's payments page on the website (valid 7 days).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const auth = await authenticateAddon(req.headers, url.searchParams.get("email"));
  if (!auth.ok) return error(auth.status, auth.code, auth.message);
  const formId = cleanText(url.searchParams.get("form_id"), 200) || undefined;

  try {
    let rows = await listOwnerPayments(auth.email, formId, 30);
    // Ask Razorpay about open auto-confirm links, in case a payer paid but
    // never came back and no webhook is set up.
    const marked = await refreshOpenLinks(auth.email, rows as never).catch((err) => {
      console.error("[formping] refresh links error", err);
      return 0;
    });
    if (marked) rows = await listOwnerPayments(auth.email, formId, 30);
    return json({
      ok: true,
      payments: rows.map((r) => ({ ...r, status_label: statusLabel(r.status as PayStatus, r.confirmed_by) })),
      dashboard_url: `${payBase(url.origin)}/payments?t=${encodeURIComponent(signDashboard(auth.email))}`,
    });
  } catch (err) {
    console.error("[formping] payments list error", err);
    return error(500, "server_error", "Could not load payments.");
  }
}
