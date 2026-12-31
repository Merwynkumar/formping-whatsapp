"use client";
// TEMPORARY. Remove before merging.
import { useState } from "react";

export default function TestForm() {
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ text: string; url?: string; err?: boolean } | null>(null);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setOut(null);
    try {
      const res = await fetch("/api/dev/razorpay-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: phone }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; pay_url?: string; error?: { message?: string } };
      if (data.ok) setOut({ text: "Sent. Open this test pay link:", url: data.pay_url });
      else setOut({ text: data.error?.message ?? `Failed (HTTP ${res.status})`, err: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="cx-card" onSubmit={send}>
      <label htmlFor="ph">Your WhatsApp number</label>
      <input id="ph" inputMode="tel" placeholder="+91…" value={phone} onChange={(e) => setPhone(e.target.value)} />
      <button className="btn" type="submit" disabled={busy || !phone.trim()}>{busy ? "Sending…" : "Send ₹1 test pay link"}</button>
      {out && (
        <p className={out.err ? "st bad" : "st ok"}>
          {out.text} {out.url ? <a href={out.url}>{out.url}</a> : null}
        </p>
      )}
    </form>
  );
}
