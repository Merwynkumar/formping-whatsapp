import type { Metadata } from "next";
import { getConnection, toInfo, webhookSecretOf } from "@/lib/gateway";
import { payBase, verifyConnect } from "@/lib/payments";
import ConnectForm from "./ConnectForm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Connect Razorpay",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function ConnectRazorpayPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  const email = verifyConnect(t);
  if (!email) {
    return (
      <section className="wrap narrow cx">
        <h1>Connect Razorpay</h1>
        <p>
          This page has expired. Open your form, choose Extensions → ResponsePing → Open ResponsePing, and press{" "}
          <strong>Connect Razorpay</strong> again.
        </p>
      </section>
    );
  }

  const conn = await getConnection(email);
  const webhook = conn
    ? { url: `${payBase()}/api/webhooks/razorpay-owner/${conn.webhook_id}`, secret: webhookSecretOf(conn) ?? "" }
    : null;

  return (
    <section className="wrap narrow cx">
      <h1>Connect Razorpay</h1>
      <p className="muted">Signed in as {email}.</p>
      <p>
        ResponsePing makes a Razorpay payment link for each form response using your own Razorpay account. Payers pay
        you directly, the payment turns <strong>Paid</strong> by itself, and they get a WhatsApp receipt. ResponsePing
        never receives or holds the money.
      </p>
      <ConnectForm t={t as string} initial={toInfo(conn)} webhook={webhook} />
    </section>
  );
}
