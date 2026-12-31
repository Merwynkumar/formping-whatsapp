// TEMPORARY test route for the Razorpay auto-confirm preview. Remove before merging.
import { error } from "@/lib/http";
import { POST as requestPayment } from "../../payments/request/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const owner = process.env.DEV_TEST_OWNER;
  if (process.env.VERCEL_ENV !== "preview" || !owner || process.env.FORMPING_VERIFY_GOOGLE_TOKEN !== "false") {
    return error(404, "not_found", "Not found.");
  }
  const body = (await req.json().catch(() => ({}))) as { to?: string };
  const inner = new Request(new URL("/api/payments/request", req.url), {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-formping-secret": process.env.FORMPING_API_SECRET ?? "" },
    body: JSON.stringify({
      user_email: owner,
      form_id: "razorpay-preview-test",
      form_title: "Razorpay test",
      response_id: `test-${Date.now()}`,
      test: true,
      to: body.to,
      default_country_code: "91",
      respondent_name: "Merwyn",
      mode: "razorpay",
      amount: 1,
      note: "Razorpay auto-confirm test",
    }),
  });
  return requestPayment(inner);
}
