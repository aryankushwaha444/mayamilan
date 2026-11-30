// src/pages/ContactUs.jsx
// TEMPLATE — have a qualified lawyer / your support lead review before publishing.
// Content-only page; mount like About.jsx / Safety.jsx so it inherits your
// Navbar/Footer layout. This route MUST be public (no auth guard).
// NOTE: there is no contact API endpoint in your server, so this page uses a
// mailto: link only — it does NOT post to a fake route. If you later want a real
// form, it needs a server endpoint + email transport (you already have
// src/config/email.js on the server); tell me and I'll build that separately.
import SEO from "../components/SEO"; // adjust props to your SEO component if needed
import "../styles/pages/legal.css";

const CONTACT_EMAIL = "info@aaryankushawaha.com"; // verbatim as you typed it

export default function ContactUs() {
  return (
    <div className="legalPage">
      <SEO
        title="Contact Us — Maya Milan"
        description="Reach the Maya Milan team for account help, privacy and data requests, safety reports, technical issues and legal inquiries."
      />
      <div className="legalInner">
        <header className="legalHeader">
          <span className="legalKicker">Support</span>
          <h1 className="legalTitle">Contact Us</h1>
          <p className="legalMeta">
            We’re here to help. For the fastest response, email us directly — we
            read every message.
          </p>
        </header>

        <div className="legalContactCard">
          <p className="legalP" style={{ margin: 0 }}>
            <strong>General & support email</strong>
          </p>
          <a className="legalEmail" href={`mailto:${CONTACT_EMAIL}`}>
            ✉ {CONTACT_EMAIL}
          </a>
          <p className="legalMeta" style={{ marginTop: 10 }}>
            Postal: [Legal Entity Name], [Registered Address]
          </p>
        </div>

        <section className="legalSection">
          <h2 className="legalH2">What you can contact us about</h2>
          <ul className="legalTopicList">
            <li className="legalTopic">
              <h3>Account & sign‑in</h3>
              <p>
                Login problems, password resets, two‑factor authentication,
                Google sign‑in, or reactivating an account during the 15‑day
                deletion grace period.
              </p>
            </li>
            <li className="legalTopic">
              <h3>Privacy & your data</h3>
              <p>
                Access, correction, export or deletion requests, consent
                withdrawal, and questions about our Privacy Policy. For deletion
                you can also use the in‑app and web account‑deletion flows.
              </p>
            </li>
            <li className="legalTopic">
              <h3>Safety & reporting</h3>
              <p>
                Harassment, fake or misleading profiles, scams or inappropriate
                content. Please also use the in‑app <strong>block</strong> and{" "}
                <strong>report</strong> tools so we can act quickly.
              </p>
            </li>
            <li className="legalTopic">
              <h3>Technical issues</h3>
              <p>
                Bugs with messaging, audio messages, 1‑to‑1 calls, notifications
                or profile photos. Include your device, OS version and app
                version if you can.
              </p>
            </li>
            <li className="legalTopic">
              <h3>Legal & business</h3>
              <p>
                Legal notices, intellectual‑property claims, partnerships, press
                or law‑enforcement requests. Mark the subject line accordingly.
              </p>
            </li>
          </ul>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">Response times</h2>
          <p className="legalP">
            We aim to reply to support and privacy requests within a few
            business days, and to safety reports as a priority. Timeframes for
            formal data requests follow the deadlines required by applicable
            law.
          </p>
        </section>

        <p className="legalNote">
          For your safety, never share passwords, one‑time codes or financial
          details over email. Our team will never ask you for them.
        </p>

        <section className="legalSection">
          <h2 className="legalH2">Related pages</h2>
          <p className="legalP">
            You may also want our Privacy Policy and Terms of Service (linked
            from the site footer), and our Safety guidance for tips on meeting
            people responsibly.
          </p>
        </section>
      </div>
    </div>
  );
}
