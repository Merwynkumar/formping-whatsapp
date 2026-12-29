import type { Metadata } from "next";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { buildUpiUrl, formatInr, getPublicPayment, isToken } from "@/lib/payments";
import PayActions from "./PayActions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Complete your payment",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function PayPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!isToken(token)) notFound();
  const p = await getPublicPayment(token);
  if (!p) notFound();

  const amount = formatInr(p.amount_paise);
  const closed = p.status === "confirmed" || p.status === "rejected";

  let upiUrl = "";
  let qrSvg = "";
  if (p.mode === "upi" && p.upi_id && p.payee_name) {
    upiUrl = buildUpiUrl({
      upi_id: p.upi_id,
      payee_name: p.payee_name,
      amount_paise: p.amount_paise,
      note: p.note,
      token: p.token,
    });
    qrSvg = await QRCode.toString(upiUrl, { type: "svg", margin: 1, errorCorrectionLevel: "M", width: 240 });
  }

  return (
    <section className="wrap narrow pay">
      {p.is_test && <p className="pay-test">Test payment request: don&apos;t pay real money unless you mean to.</p>}
      <p className="pay-for">{p.form_title}</p>
      <h1 className="pay-amount">{amount || "Payment"}</h1>
      <p className="pay-to">
        {p.mode === "upi" ? (
          <>
            To <strong>{p.payee_name}</strong> by UPI
          </>
        ) : (
          <>Through the form owner&apos;s payment page</>
        )}
        {p.note ? <> · {p.note}</> : null}
      </p>

      {p.status === "confirmed" && <p className="pay-banner ok">The form owner has confirmed this payment. Thank you!</p>}
      {p.status === "rejected" && (
        <p className="pay-banner warn">
          The form owner marked this payment as not received. Please contact them if you have already paid.
        </p>
      )}

      <PayActions
        token={p.token}
        mode={p.mode}
        upiUrl={upiUrl}
        qrSvg={qrSvg}
        upiId={p.upi_id ?? ""}
        amountText={amount}
        amountPlain={p.amount_paise ? (p.amount_paise / 100).toFixed(p.amount_paise % 100 ? 2 : 0) : ""}
        linkUrl={p.link_url ?? ""}
        closed={closed}
        initialReference={p.utr ?? ""}
      />

      <p className="pay-fine">
        Your money goes directly to the form owner. ResponsePing only sends this link and never receives or holds
        payments. For refunds or questions, contact the form owner.
      </p>
    </section>
  );
}
