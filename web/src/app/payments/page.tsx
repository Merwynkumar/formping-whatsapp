import type { Metadata } from "next";
import { listOwnerPayments, statusLabel, verifyDashboard, type PayStatus } from "@/lib/payments";
import { refreshOpenLinks } from "@/lib/gateway";
import PaymentsTable from "./PaymentsTable";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Your payments",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  const email = verifyDashboard(t);

  if (!email) {
    return (
      <section className="wrap narrow pm">
        <h1>Your payments</h1>
        <p>
          This link has expired or isn&apos;t valid. Open your form, choose Extensions → ResponsePing → Open
          ResponsePing, and press <strong>See all payments</strong> to get a fresh link.
        </p>
      </section>
    );
  }

  let rows = await listOwnerPayments(email, undefined, 200);
  const marked = await refreshOpenLinks(email, rows as never).catch(() => 0);
  if (marked) rows = await listOwnerPayments(email, undefined, 200);
  return (
    <section className="wrap pm">
      <h1>Your payments</h1>
      <p className="muted">
        Signed in as {email}. Payment requests sent from all your forms, newest first. Check each UPI reference against
        your bank or UPI app before you confirm it. Razorpay payments turn Paid by themselves.
      </p>
      <PaymentsTable
        t={t as string}
        initial={rows.map((r) => ({ ...r, status_label: statusLabel(r.status as PayStatus, r.confirmed_by) }))}
      />
    </section>
  );
}
