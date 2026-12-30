"use client";

import { useState } from "react";

interface Row {
  token?: string;
  form_title?: string;
  is_test?: boolean;
  mode?: "upi" | "link" | "razorpay";
  confirmed_by?: "owner" | "gateway" | null;
  gateway_payment_id?: string | null;
  amount_paise?: number | null;
  note?: string | null;
  respondent_label?: string | null;
  respondent_phone?: string | null;
  status?: string;
  status_label: string;
  utr?: string | null;
  created_at?: string;
}

function inr(paise?: number | null) {
  if (!paise) return "–";
  return "₹" + (paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

function tone(status?: string) {
  if (status === "confirmed") return "st ok";
  if (status === "reference_submitted") return "st warn";
  if (status === "rejected" || status === "send_failed") return "st bad";
  return "st";
}

export default function PaymentsTable({ t, initial }: { t: string; initial: Row[] }) {
  const [rows, setRows] = useState(initial);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  async function act(token: string, action: "confirm" | "reject" | "reopen") {
    setBusy(token);
    setErr("");
    try {
      const res = await fetch("/api/dashboard/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ t, token, action }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; payment?: Row; error?: { message?: string } };
      if (res.ok && data.ok && data.payment) {
        setRows((rs) => rs.map((r) => (r.token === token ? { ...r, ...data.payment } : r)));
      } else {
        setErr(data.error?.message ?? "Could not update. Please try again.");
      }
    } catch {
      setErr("Could not update. Please check your connection.");
    } finally {
      setBusy("");
    }
  }

  if (!rows.length) return <p>No payment requests yet.</p>;

  return (
    <>
      {err && <p className="st bad">{err}</p>}
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Form</th>
              <th>Who</th>
              <th>Amount</th>
              <th>Status</th>
              <th>Reference</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.token}>
                <td>{r.created_at ? new Date(r.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : ""}</td>
                <td>
                  {r.form_title}
                  {r.is_test ? <span className="muted"> (test)</span> : null}
                </td>
                <td>
                  {r.respondent_label || "–"}
                  <div className="muted">{r.respondent_phone}</div>
                </td>
                <td>
                  {inr(r.amount_paise)}
                  <div className="muted">{r.mode === "upi" ? "UPI" : r.mode === "razorpay" ? "Razorpay" : "Link"}</div>
                </td>
                <td className={tone(r.status)}>{r.status_label}</td>
                <td>{r.gateway_payment_id || r.utr || <span className="muted">–</span>}</td>
                <td>
                  {r.confirmed_by === "gateway" ? <span className="muted">Confirmed by Razorpay</span> : (<>
                  {r.status !== "confirmed" && (
                    <button disabled={busy === r.token} onClick={() => act(r.token!, "confirm")}>Mark paid</button>
                  )}
                  {r.status !== "rejected" && r.status !== "confirmed" && (
                    <button disabled={busy === r.token} onClick={() => act(r.token!, "reject")}>Not received</button>
                  )}
                  {(r.status === "confirmed" || r.status === "rejected") && (
                    <button disabled={busy === r.token} onClick={() => act(r.token!, "reopen")}>Undo</button>
                  )}
                  </>)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
