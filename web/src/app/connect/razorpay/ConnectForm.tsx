"use client";

import { useState } from "react";

interface Info {
  connected: boolean;
  key_id_hint?: string;
  key_mode?: "test" | "live";
  connected_at?: string;
  webhook_seen_at?: string | null;
}

interface Props {
  t: string;
  initial: Info;
  webhook: { url: string; secret: string } | null;
}

export default function ConnectForm({ t, initial, webhook }: Props) {
  const [info, setInfo] = useState<Info>(initial);
  const [keyId, setKeyId] = useState("");
  const [keySecret, setKeySecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  const [copied, setCopied] = useState("");

  async function post(path: string, body: Record<string, unknown>) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t, ...body }),
    });
    return (await res.json().catch(() => ({}))) as { ok?: boolean; connection?: Info; error?: { message?: string } };
  }

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const data = await post("/api/razorpay/connect", { key_id: keyId, key_secret: keySecret });
      if (data.ok && data.connection) {
        setInfo(data.connection);
        setKeySecret("");
        setKeyId("");
        setMsg({ text: "Razorpay is connected. Reload this page to see your webhook details." });
      } else {
        setMsg({ text: data.error?.message ?? "Could not connect. Please try again.", err: true });
      }
    } catch {
      setMsg({ text: "Could not connect. Please check your connection and try again.", err: true });
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!window.confirm("Disconnect Razorpay? Forms using Razorpay will stop sending pay links until you connect again.")) return;
    setBusy(true);
    setMsg(null);
    try {
      const data = await post("/api/razorpay/disconnect", {});
      if (data.ok) {
        setInfo({ connected: false });
        setMsg({ text: "Disconnected. Your keys were deleted from ResponsePing." });
      } else {
        setMsg({ text: data.error?.message ?? "Could not disconnect.", err: true });
      }
    } finally {
      setBusy(false);
    }
  }

  async function copy(value: string, what: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(what);
      setTimeout(() => setCopied(""), 2000);
    } catch {
      setCopied("");
    }
  }

  return (
    <div className="cx-body">
      {info.connected ? (
        <div className="cx-card">
          <p className="cx-ok">
            Connected: key {info.key_id_hint} ({info.key_mode === "live" ? "live mode" : "test mode, no real money"})
          </p>
          <button type="button" className="btn ghost" disabled={busy} onClick={disconnect}>
            Disconnect
          </button>
        </div>
      ) : null}

      <form className="cx-card" onSubmit={connect}>
        <h2>{info.connected ? "Replace your key" : "Paste your Razorpay API key"}</h2>
        <ol className="cx-steps">
          <li>Open the Razorpay Dashboard and go to Accounts &amp; Settings → API Keys.</li>
          <li>Generate a key (use Test mode first to try it). Razorpay shows the Key Secret only once.</li>
          <li>
            If another app or website already uses your Razorpay key, don&apos;t regenerate it, because that stops the
            other app. Paste the same Key Secret you saved for it.
          </li>
          <li>Paste the Key ID and Key Secret here.</li>
        </ol>
        <label htmlFor="kid">Key ID</label>
        <input
          id="kid"
          autoComplete="off"
          spellCheck={false}
          placeholder="rzp_live_… or rzp_test_…"
          value={keyId}
          onChange={(e) => setKeyId(e.target.value)}
        />
        <label htmlFor="ksec">Key Secret</label>
        <input
          id="ksec"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={keySecret}
          onChange={(e) => setKeySecret(e.target.value)}
        />
        <button type="submit" className="btn" disabled={busy || !keyId.trim() || !keySecret.trim()}>
          {busy ? "Checking…" : "Connect Razorpay"}
        </button>
        <p className="muted small">
          We check the key with Razorpay, then store the secret encrypted. It is never shown again, and you can
          disconnect or regenerate the key in Razorpay at any time.
        </p>
        {msg && <p className={msg.err ? "st bad" : "st ok"}>{msg.text}</p>}
      </form>

      {info.connected && webhook ? (
        <div className="cx-card">
          <h2>Optional: instant updates</h2>
          <p className="muted">
            Payments already turn Paid when the payer returns from Razorpay, and when you open your payments list. Add
            this webhook so they turn Paid instantly even if the payer closes the page.
          </p>
          <ol className="cx-steps">
            <li>Razorpay Dashboard → Accounts &amp; Settings → Webhooks → Add New Webhook.</li>
            <li>Webhook URL and Secret: copy them from below.</li>
            <li>Active events: tick only <strong>payment_link.paid</strong>, then save.</li>
          </ol>
          <div className="cx-copy">
            <span>URL</span>
            <code>{webhook.url}</code>
            <button type="button" onClick={() => copy(webhook.url, "url")}>{copied === "url" ? "Copied" : "Copy"}</button>
          </div>
          <div className="cx-copy">
            <span>Secret</span>
            <code>{webhook.secret}</code>
            <button type="button" onClick={() => copy(webhook.secret, "sec")}>{copied === "sec" ? "Copied" : "Copy"}</button>
          </div>
          <p className="muted small">
            {info.webhook_seen_at
              ? `Last webhook received ${new Date(info.webhook_seen_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}.`
              : "No webhook received yet."}
          </p>
        </div>
      ) : null}
    </div>
  );
}
