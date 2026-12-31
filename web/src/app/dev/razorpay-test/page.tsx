// TEMPORARY test page for the Razorpay auto-confirm preview. Remove before merging.
import { notFound } from "next/navigation";
import { getConnection, toInfo } from "@/lib/gateway";
import { signConnect } from "@/lib/payments";
import TestForm from "./TestForm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "Razorpay test", robots: { index: false, follow: false } };

export default async function RazorpayTestPage() {
  const owner = process.env.DEV_TEST_OWNER;
  if (process.env.VERCEL_ENV !== "preview" || !owner) notFound();
  const info = toInfo(await getConnection(owner));
  return (
    <section className="wrap narrow cx">
      <h1>Razorpay auto-confirm test</h1>
      <p className="muted">Test version only. Account: {owner}</p>
      <ol className="cx-steps">
        <li>
          <a href={`/connect/razorpay?t=${encodeURIComponent(signConnect(owner))}`}>Open the connect page</a> and paste
          your Razorpay <strong>test mode</strong> Key ID and Key Secret.{" "}
          {info.connected ? `Connected now: ${info.key_id_hint} (${info.key_mode}).` : "Not connected yet."}
        </li>
        <li>Enter your WhatsApp number below and press Send. A ₹1 test pay link goes to your WhatsApp.</li>
        <li>Open the pay link shown here, pay with Razorpay test mode, and check that it says Payment received.</li>
      </ol>
      <TestForm />
    </section>
  );
}
