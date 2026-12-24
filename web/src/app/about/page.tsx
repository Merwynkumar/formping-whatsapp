import type { Metadata } from "next";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  title: "About",
  description: `${site.name} is built and run by ${site.company}, a company registered in India.`,
};

export default function About() {
  return (
    <article className="legal wrap">
      <h1>About {site.name}</h1>
      <p>
        {site.name} is built and run by <strong>{site.company}</strong>, a company registered in India. We make a Google
        Forms™ add-on that sends form responses to WhatsApp.
      </p>

      <h2>Registered address</h2>
      <p>
        {site.company}
        <br />
        Plot No 16 &amp; 17, 1st Street, Bharathiyar Nagar, Mettukupam TPKM,
        <br />
        Chennai, Tamil Nadu 600097, India
      </p>

      <h2>Contact</h2>
      <p>
        Email: <a href={`mailto:${site.supportEmail}`}>{site.supportEmail}</a>
      </p>

      <p className="meta">Google Forms™ is a trademark of Google LLC.</p>
    </article>
  );
}
