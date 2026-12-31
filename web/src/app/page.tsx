import Link from "next/link";
import { site } from "@/lib/site";

const faqs = [
  {
    q: "Do I need a WhatsApp Business or Meta account?",
    a: "No. Messages are sent from our verified WhatsApp number. You only enter your own WhatsApp number in the add-on.",
  },
  {
    q: "What does the respondent auto-reply do?",
    a: "On Pro, the person who filled your form gets an instant WhatsApp confirmation, addressed to them by name, using a phone-number question from your form.",
  },
  {
    q: "How do payments work?",
    a: "Add your UPI ID, or paste a payment link from Razorpay, PayPal, Stripe or any other provider. After someone submits, they get a WhatsApp message with a pay link: on a phone it opens their UPI app with the amount filled in, and on a computer it shows a QR code. They can enter their UPI reference, and you mark each payment as received in the add-on. The money goes straight to you; we never hold it.",
  },
  {
    q: "What counts as a message?",
    a: "Each WhatsApp message we send counts once. Free includes 25 a month and Pro includes 1,000 a month. Usage resets every month.",
  },
  {
    q: "What can the add-on see in my Google account?",
    a: "Only the form you open it in. It never reads your other files. See our Privacy Policy for details.",
  },
  {
    q: "How do I cancel?",
    a: "Cancel any time from your subscription. You keep Pro until the end of the period you paid for.",
  },
  {
    q: "How do I get help?",
    a: `Email ${site.supportEmail} and we will reply by email.`,
  },
];

export default function Home() {
  return (
    <>
      <section className="hero wrap">
        <div className="hero-copy">
          <span className="pill">Google Forms add-on</span>
          <h1>
            Get a <span className="hl">WhatsApp</span> message for every Google Form response.
          </h1>
          <p className="lead">
            {site.name} pings you on WhatsApp the moment someone submits your form, and can send the respondent an
            instant confirmation too. No Meta or Twilio account to set up.
          </p>
          <div className="cta-row">
            <a className="btn" href={site.marketplaceUrl}>
              Install free
            </a>
            <Link className="btn ghost" href="#how">
              See how it works
            </Link>
          </div>
          <p className="note">Free plan includes 25 messages a month. No credit card needed.</p>
        </div>

        <div className="phone" aria-hidden>
          <div className="phone-bar">
            <span className="avatar">R</span>
            <div>
              <strong>{site.name}</strong>
              <small>business account</small>
            </div>
          </div>
          <div className="chat">
            <div className="bubble">
              You have a new response on your form <b>Customer Feedback</b>.
              <br />
              <br />
              Details: Name: Priya | Message: Loved the demo | Phone: +91 98xxx
              <br />
              <br />
              <span className="fine">This is an automated alert from {site.name} for Google Forms.</span>
              <time>10:42</time>
            </div>
          </div>
        </div>
      </section>

      <section className="strip">
        <div className="wrap strip-inner">
          <span>Instant alerts</span>
          <span>Respondent auto-replies</span>
          <span>Works on any Google Form</span>
          <span>Form-only permissions</span>
        </div>
      </section>

      <section className="section wrap" id="how">
        <h2 className="center">Set up in 3 simple steps</h2>
        <div className="steps3">
          <div className="step">
            <span className="num">1</span>
            <h3>Install the add-on</h3>
            <p>Add {site.name} from the Google Workspace Marketplace and open it from any form.</p>
          </div>
          <div className="step">
            <span className="num">2</span>
            <h3>Enter your WhatsApp number</h3>
            <p>Add your number with country code and choose which answers to include in the message.</p>
          </div>
          <div className="step">
            <span className="num">3</span>
            <h3>Send a test, then switch on</h3>
            <p>Press Send Test WhatsApp, set the add-on to Active, and new responses arrive in seconds.</p>
          </div>
        </div>
      </section>

      <section className="section wrap" id="features">
        <h2 className="center">Built for people who live on WhatsApp</h2>
        <div className="grid">
          <div className="card">
            <h3>Instant owner alerts</h3>
            <p>A message to your number on every submission, with the answers you choose.</p>
          </div>
          <div className="card">
            <h3>Respondent auto-reply</h3>
            <p>Pro: send the person who filled the form a personalised WhatsApp confirmation.</p>
          </div>
          <div className="card">
            <h3>Collect payments by UPI</h3>
            <p>Send respondents a WhatsApp pay link to your own UPI ID or payment link. The money comes straight to you.</p>
          </div>
          <div className="card">
            <h3>Variables from your form</h3>
            <p>Click chips like {"{{Name}}"} or {"{{Phone}}"} to insert any answer into the message.</p>
          </div>
          <div className="card">
            <h3>Minimal permissions</h3>
            <p>Access is limited to the current form only. We never read your other files.</p>
          </div>
        </div>
      </section>

      <section className="section wrap" id="pricing">
        <h2 className="center">Simple pricing</h2>
        <div className="grid two">
          <div className="card">
            <h3>Free</h3>
            <div className="price">
              $0 <small>/ month</small>
            </div>
            <ul>
              <li>25 WhatsApp messages / month</li>
              <li>Owner alerts</li>
              <li>Collect payments by UPI ID or payment link</li>
              <li>Variable mapping</li>
            </ul>
          </div>
          <div className="card featured">
            <span className="badge">Most popular</span>
            <h3>Pro</h3>
            <div className="price">
              $12 <small>/ month · or ₹499 / month in India</small>
            </div>
            <ul>
              <li>1,000 WhatsApp messages / month</li>
              <li>Owner alerts + respondent auto-replies</li>
              <li>Collect payments by UPI ID or payment link</li>
              <li>Priority email support</li>
            </ul>
          </div>
        </div>
        <p className="note center">
          Each payment message counts as one WhatsApp message, and the money you collect goes straight to you. Pro is
          billed through Razorpay. Cancel any time.
        </p>
      </section>

      <section className="section wrap narrow" id="faq">
        <h2 className="center">Frequently asked questions</h2>
        {faqs.map((f) => (
          <details key={f.q} className="faq">
            <summary>{f.q}</summary>
            <p>{f.a}</p>
          </details>
        ))}
      </section>

      <section className="section wrap">
        <div className="closing">
          <h2>Never miss a form response again.</h2>
          <p>Install {site.name} free from the Google Workspace Marketplace.</p>
          <a className="btn light" href={site.marketplaceUrl}>
            Install free
          </a>
        </div>
        <p className="note center disclaimer">
          {site.name} is not affiliated with, endorsed by, or sponsored by WhatsApp, Meta or Google. Read our{" "}
          <Link href="/privacy">Privacy Policy</Link> and <Link href="/terms">Terms of Service</Link>.
        </p>
      </section>
    </>
  );
}
