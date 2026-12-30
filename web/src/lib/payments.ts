import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { db } from "./supabase";
import { optionalEnv, requireEnv } from "./env";
import { site } from "./site";

/**
 * Payments v1: the form owner's own UPI ID, or a payment link they paste from
 * any gateway (Razorpay, PayPal, Stripe, Instamojo...). ResponsePing never
 * handles money and holds no gateway keys. It sends the respondent a WhatsApp
 * message with a link to /pay/<token>, and keeps a small record so the owner
 * can see who says they paid and mark it confirmed.
 */

export type PayMode = "upi" | "link" | "razorpay";
export type PayStatus =
  | "pending"
  | "sent"
  | "send_failed"
  | "opened"
  | "reference_submitted"
  | "confirmed"
  | "rejected";

export interface PaymentRow {
  id: string;
  token: string;
  owner_email: string;
  form_id: string;
  form_title: string;
  response_id: string;
  is_test: boolean;
  mode: PayMode;
  upi_id: string | null;
  payee_name: string | null;
  link_url: string | null;
  amount_paise: number | null;
  currency: "INR";
  note: string | null;
  respondent_label: string | null;
  respondent_phone: string | null;
  status: PayStatus;
  utr: string | null;
  meta_message_id: string | null;
  error: string | null;
  opened_at: string | null;
  reference_at: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
  gateway_link_id: string | null;
  gateway_link_url: string | null;
  gateway_payment_id: string | null;
  gateway_checked_at: string | null;
  paid_at: string | null;
  confirmed_by: "owner" | "gateway" | null;
  receipt_status: "sent" | "failed" | "skipped_quota" | "skipped_no_phone" | null;
}

/** Fields the owner (sidebar / dashboard) may see. */
export const OWNER_FIELDS =
  "token, form_id, form_title, is_test, mode, amount_paise, currency, note, respondent_label, respondent_phone, status, utr, error, opened_at, reference_at, decided_at, created_at, confirmed_by, gateway_link_id, gateway_payment_id, gateway_checked_at, paid_at, receipt_status";

/** Fields the public pay page needs. Never the owner's email. */
export const PUBLIC_FIELDS =
  "token, form_title, mode, upi_id, payee_name, link_url, amount_paise, currency, note, status, utr, is_test, gateway_link_url, gateway_payment_id, confirmed_by";

// UPI lets one P2P payment go up to ₹1,00,000 (some categories higher).
// Payment links can be bigger; cap at ₹1 crore as a sanity limit.
export const UPI_MAX_PAISE = 100_000_00;
export const LINK_MAX_PAISE = 1_00_00_000_00;

const UPI_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,255}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/;

export function normalizeUpiId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().replace(/\s+/g, "");
  return UPI_RE.test(v) ? v : null;
}

/** https only, no credentials, no javascript:/data:, and not our own pay pages. */
export function normalizePayLink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (v.length > 600) return null;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  if (!url.hostname.includes(".")) return null;
  const own = new URL(site.url).hostname.replace(/^www\./, "");
  if (url.hostname.replace(/^www\./, "") === own && url.pathname.startsWith("/pay")) return null;
  return url.toString();
}

/** Payee / note text: printable, single line, trimmed. */
export function cleanText(value: unknown, max: number): string {
  const s = typeof value === "string" ? value : value == null ? "" : String(value);
  return s
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, max);
}

/**
 * Amount in rupees (number or string like "499", "499.50") -> paise.
 * Returns null for "no amount" and undefined for an invalid value.
 */
export function toPaise(value: unknown, max: number): number | null | undefined {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).replace(/[,\s₹]/g, ""));
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const paise = Math.round(n * 100);
  if (paise < 100 || paise > max) return undefined; // at least ₹1
  return paise;
}

export function formatInr(paise: number | null | undefined): string {
  if (!paise) return "";
  const rupees = paise / 100;
  return (
    "₹" +
    rupees.toLocaleString("en-IN", {
      minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    })
  );
}

/** upi://pay link per NPCI's UPI linking spec. */
export function buildUpiUrl(p: {
  upi_id: string;
  payee_name: string;
  amount_paise: number | null;
  note: string | null;
  token: string;
}): string {
  const q: string[] = [];
  const add = (k: string, v: string) => q.push(`${k}=${encodeURIComponent(v)}`);
  // UPI apps expect the VPA with a literal "@" (some fail on %40).
  q.push(`pa=${encodeURIComponent(p.upi_id).replace(/%40/g, "@")}`);
  add("pn", p.payee_name);
  if (p.amount_paise) add("am", (p.amount_paise / 100).toFixed(2));
  add("cu", "INR");
  if (p.note) add("tn", p.note.slice(0, 50));
  return `upi://pay?${q.join("&")}`;
}

/** UPI transaction reference (UTR / RRN) is 12 digits; links get any short ID. */
export function normalizeReference(value: unknown, mode: PayMode): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().replace(/\s+/g, "");
  if (mode === "upi") return /^\d{12}$/.test(v) ? v : null;
  return /^[A-Za-z0-9_\-./]{4,40}$/.test(v) ? v : null; // link and razorpay
}

export function newToken(): string {
  return randomBytes(16).toString("base64url"); // 22 chars, 128 bits
}

export function isToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(value);
}

export function payUrl(token: string, origin?: string): string {
  return `${payBase(origin)}/pay/${token}`;
}

/**
 * Where /pay links point. Production: the site URL. A preview deployment uses
 * its own origin so the new page can be tried before it is on responseping.com.
 */
export function payBase(origin?: string): string {
  const explicit = optionalEnv("PAY_BASE_URL");
  if (explicit) return explicit.replace(/\/+$/, "");
  if (process.env.VERCEL_ENV === "preview" && origin) return origin.replace(/\/+$/, "");
  return site.url.replace(/\/+$/, "");
}

// -----------------------------------------------------------------------------
// Owner dashboard links (no login system: a signed, expiring link that the
// sidebar creates for the signed-in Google user).
// -----------------------------------------------------------------------------

// Each purpose has its own key, so a 7-day payments link can never be used
// to change the owner's Razorpay connection.
type LinkPurpose = "dashboard" | "connect";

function purposeKey(purpose: LinkPurpose): Buffer {
  return createHmac("sha256", requireEnv("FORMPING_API_SECRET")).update(`responseping-${purpose}-v1`).digest();
}

function signFor(purpose: LinkPurpose, email: string, ttlSeconds: number): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const body = Buffer.from(JSON.stringify({ e: email, x: exp })).toString("base64url");
  const sig = createHmac("sha256", purposeKey(purpose)).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function signDashboard(email: string, ttlSeconds = 7 * 24 * 3600): string {
  return signFor("dashboard", email, ttlSeconds);
}

export function verifyDashboard(token: unknown): string | null {
  return verifyFor("dashboard", token);
}

/** Short-lived link to the Razorpay connect page (30 minutes). */
export function signConnect(email: string, ttlSeconds = 30 * 60): string {
  return signFor("connect", email, ttlSeconds);
}

export function verifyConnect(token: unknown): string | null {
  return verifyFor("connect", token);
}

function verifyFor(purpose: LinkPurpose, token: unknown): string | null {
  if (typeof token !== "string" || token.length > 600) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", purposeKey(purpose)).update(body).digest();
  let given: Buffer;
  try {
    given = Buffer.from(sig, "base64url");
  } catch {
    return null;
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { e?: string; x?: number };
    if (!data.e || !data.x || data.x * 1000 < Date.now()) return null;
    return data.e;
  } catch {
    return null;
  }
}

// -----------------------------------------------------------------------------
// Data access
// -----------------------------------------------------------------------------

export async function getPublicPayment(token: string) {
  const { data, error } = await db()
    .from("formping_payments")
    .select(PUBLIC_FIELDS)
    .eq("token", token)
    .maybeSingle();
  if (error) throw new Error(`load payment failed: ${error.message}`);
  return data as Pick<
    PaymentRow,
    | "token"
    | "form_title"
    | "mode"
    | "upi_id"
    | "payee_name"
    | "link_url"
    | "amount_paise"
    | "currency"
    | "note"
    | "status"
    | "utr"
    | "is_test"
    | "gateway_link_url"
    | "gateway_payment_id"
    | "confirmed_by"
  > | null;
}

/** Server-only fields for a status check from the pay page. Never sent to the browser. */
export async function getPaymentForRefresh(token: string) {
  const { data, error } = await db()
    .from("formping_payments")
    .select("token, owner_email, mode, status, gateway_link_id, gateway_checked_at, created_at")
    .eq("token", token)
    .maybeSingle();
  if (error) throw new Error(`load payment failed: ${error.message}`);
  return data as Pick<
    PaymentRow,
    "token" | "owner_email" | "mode" | "status" | "gateway_link_id" | "gateway_checked_at" | "created_at"
  > | null;
}

export async function listOwnerPayments(email: string, formId?: string, limit = 50) {
  let q = db()
    .from("formping_payments")
    .select(OWNER_FIELDS)
    .eq("owner_email", email)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (formId) q = q.eq("form_id", formId);
  const { data, error } = await q;
  if (error) throw new Error(`list payments failed: ${error.message}`);
  return (data ?? []) as Partial<PaymentRow>[];
}

export type OwnerAction = "confirm" | "reject" | "reopen";

const ACTION_STATUS: Record<OwnerAction, PayStatus> = {
  confirm: "confirmed",
  reject: "rejected",
  reopen: "sent",
};

export async function ownerDecide(email: string, token: string, action: OwnerAction) {
  const now = new Date().toISOString();
  const { data: row, error: readErr } = await db()
    .from("formping_payments")
    .select("status, utr, confirmed_by")
    .eq("owner_email", email)
    .eq("token", token)
    .maybeSingle();
  if (readErr) throw new Error(`load payment failed: ${readErr.message}`);
  if (!row) return null;
  // Razorpay already proved this one paid; the owner can't undo it here.
  if (row.confirmed_by === "gateway") return "locked" as const;

  let next = ACTION_STATUS[action];
  if (action === "reopen") next = row.utr ? "reference_submitted" : "sent";

  const { data, error } = await db()
    .from("formping_payments")
    .update({
      status: next,
      decided_at: action === "reopen" ? null : now,
      confirmed_by: action === "confirm" ? "owner" : null,
      updated_at: now,
    })
    .eq("owner_email", email)
    .eq("token", token)
    .or("confirmed_by.is.null,confirmed_by.eq.owner")
    .select(OWNER_FIELDS)
    .maybeSingle();
  if (error) throw new Error(`update payment failed: ${error.message}`);
  return data as Partial<PaymentRow> | null;
}

/** Status label for owners and respondents. */
export function statusLabel(status: PayStatus | undefined, confirmedBy?: string | null): string {
  if (status === "confirmed" && confirmedBy === "gateway") return "Paid (Razorpay)";
  switch (status) {
    case "pending":
      return "Preparing";
    case "sent":
      return "Waiting for payment";
    case "send_failed":
      return "WhatsApp not delivered";
    case "opened":
      return "Payment page opened";
    case "reference_submitted":
      return "Says paid: check reference";
    case "confirmed":
      return "Paid (confirmed)";
    case "rejected":
      return "Not received";
    default:
      return "";
  }
}

export function maskPhone(phone: string): string {
  if (phone.length <= 6) return phone;
  return phone.slice(0, 4) + "*".repeat(phone.length - 6) + phone.slice(-2);
}
