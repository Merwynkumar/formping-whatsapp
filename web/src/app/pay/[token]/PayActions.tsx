"use client";

import { useEffect, useState } from "react";

interface Props {
  token: string;
  mode: "upi" | "link" | "razorpay";
  upiUrl: string;
  qrSvg: string;
  upiId: string;
  amountText: string;
  amountPlain: string;
  linkUrl: string;
  closed: boolean;
  initialReference: string;
}

export default function PayActions(p: Props) {
  const [reference, setReference] = useState(p.initialReference);
  const [saved, setSaved] = useState(!!p.initialReference);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  const [copied, setCopied] = useState("");

  // Record the visit from the browser (not on the server render), so link
  // previews and crawlers don't count as "opened".
  useEffect(() => {
    fetch(`/api/pay/${p.token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "opened" }),
      keepalive: true,
    }).catch(() => undefined);
  }, [p.token]);

  async function copy(value: string, what: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(what);
      setTimeout(() => setCopied(""), 2000);
    } catch {
      setCopied("");
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/pay/${p.token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reference", reference }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: { message?: string } };
      if (res.ok && data.ok) {
        setSaved(true);
        setMsg({ text: "Thanks! The form owner will check it and confirm." });
      } else {
        setMsg({ text: data.error?.message ?? "Could not save. Please try again.", err: true });
      }
    } catch {
      setMsg({ text: "Could not save. Please check your connection and try again.", err: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pay-actions">
      {!p.closed && p.mode === "upi" && (
        <>
          <div className="pay-mobile">
            <a className="btn pay-btn" href={p.upiUrl}>
              Pay {p.amountText} with a UPI app
            </a>
            <p className="pay-hint">Opens GPay, PhonePe, Paytm or your bank app with the details filled in.</p>
          </div>

          <div className="pay-qr">
            <div className="pay-qr-img" dangerouslySetInnerHTML={{ __html: p.qrSvg }} />
            <p className="pay-hint">Scan with any UPI app.</p>
          </div>

          <div className="pay-copy">
            <div>
              <span className="pay-label">UPI ID</span>
              <code>{p.upiId}</code>
              <button type="button" onClick={() => copy(p.upiId, "id")}>{copied === "id" ? "Copied" : "Copy"}</button>
            </div>
            {p.amountPlain && (
              <div>
                <span className="pay-label">Amount</span>
                <code>{p.amountText}</code>
                <button type="button" onClick={() => copy(p.amountPlain, "amt")}>
                  {copied === "amt" ? "Copied" : "Copy"}
                </button>
              </div>
            )}
            <p className="pay-hint">If the app button doesn&apos;t work, pay this UPI ID from your UPI app.</p>
          </div>
        </>
      )}

      {!p.closed && p.mode === "link" && (
        <div className="pay-link">
          <a className="btn pay-btn" href={p.linkUrl} rel="noopener noreferrer nofollow">
            Continue to payment{p.amountText ? ` (${p.amountText})` : ""}
          </a>
          <p className="pay-hint">You&apos;ll go to the form owner&apos;s own payment page.</p>
        </div>
      )}

      {!p.closed && p.mode === "razorpay" && (
        <div className="pay-link">
          {p.linkUrl ? (
            <a className="btn pay-btn" href={p.linkUrl} rel="noopener noreferrer nofollow">
              Pay {p.amountText} with Razorpay
            </a>
          ) : (
            <p className="pay-msg err">This payment link isn&apos;t ready. Please contact the form owner.</p>
          )}
          <p className="pay-hint">UPI, cards, netbanking and wallets. After paying you come back here, and your WhatsApp receipt follows.</p>
        </div>
      )}

      {!p.closed && p.mode !== "razorpay" && (
        <form className="pay-ref" onSubmit={submit}>
          <label htmlFor="ref">
            {saved ? "Payment reference sent" : "Already paid? Add your payment reference"}
          </label>
          <div className="pay-ref-row">
            <input
              id="ref"
              inputMode={p.mode === "upi" ? "numeric" : "text"}
              autoComplete="off"
              placeholder={p.mode === "upi" ? "12-digit UPI reference (UTR)" : "Payment or order ID"}
              value={reference}
              onChange={(e) => {
                setReference(e.target.value);
                setSaved(false);
              }}
              maxLength={40}
            />
            <button type="submit" disabled={busy || !reference.trim()}>
              {busy ? "Sending…" : saved ? "Update" : "Send"}
            </button>
          </div>
          <p className="pay-hint">
            {p.mode === "upi"
              ? "Find it in your UPI app under the payment's details (UPI Ref. No. or UTR)."
              : "Find it on the receipt or confirmation email from the payment page."}
          </p>
          {msg && <p className={msg.err ? "pay-msg err" : "pay-msg"}>{msg.text}</p>}
        </form>
      )}
    </div>
  );
}
