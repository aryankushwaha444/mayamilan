// src/pages/PrivacyPolicy.jsx
// TEMPLATE — have a qualified lawyer review before publishing.
// Content-only page: mount it the SAME way as About.jsx / Safety.jsx so it
// inherits your Navbar/Footer layout. If your public routes are NOT wrapped in
// a shared layout, wrap this in <Navbar/> … <Footer/> exactly like those pages
// (paste About.jsx and I'll match the chrome).
// This route MUST be public (no auth guard) — Play requires the privacy URL to
// load without login.
import SEO from "../components/SEO"; // if your SEO uses different prop names,
// adjust to match (paste SEO.jsx and I'll align).
import "../styles/pages/legal.css";

const CONTACT_EMAIL = "info@aaryankushawaha.com.np"; // used verbatim as you typed it

export default function PrivacyPolicy() {
  return (
    <div className="legalPage">
      <SEO
        title="Privacy Policy — Maya Milan"
        description="How Maya Milan collects, uses, shares and protects your personal data across our website and mobile apps, and the rights and choices available to you."
      />
      <div className="legalInner">
        <header className="legalHeader">
          <span className="legalKicker">Legal</span>
          <h1 className="legalTitle">Privacy Policy</h1>
          <p className="legalMeta">
            <strong>Operator:</strong> [Legal Entity Name], [Registered Address]
            · <strong>Contact:</strong>{" "}
            <a className="legalLink" href={`mailto:${CONTACT_EMAIL}`}>
              {CONTACT_EMAIL}
            </a>
          </p>
          <p className="legalMeta">
            <strong>Effective date:</strong> [Effective Date] ·{" "}
            <strong>Last updated:</strong> November 30, 2026
          </p>
        </header>

        <p className="legalNote">
          This policy describes how <strong>Maya Milan</strong> (“we”, “us”,
          “our”) handles personal data when you use our website and our iOS /
          Android applications (together, the “Service”). By using the Service
          you agree to this policy. If you do not agree, please do not use the
          Service.
        </p>

        <section className="legalSection">
          <h2 className="legalH2">1. Information We Collect</h2>
          <h3 className="legalH3">a) Information you give us</h3>
          <ul className="legalList">
            <li>
              <strong>Account data:</strong> name, email address, and password.
              Passwords are never stored in plain text — they are hashed with{" "}
              <strong>Argon2</strong> before being saved.
            </li>
            <li>
              <strong>Profile / biodata:</strong> date of birth, gender,
              relationship goal, and the matrimonial details you choose to fill
              — religion, caste / community, highest degree, occupation, height,
              diet, family type, family values, origin city and country — plus
              profile photographs and any bio you write. Every biodata field is
              optional; leaving a field blank stores it as “Not specified”.
            </li>
            <li>
              <strong>Sensitive categories:</strong> religion and caste /
              community are special‑category data. We process them only with
              your explicit consent and solely to provide the matrimonial
              matching you asked for. You may leave them empty at any time.
            </li>
            <li>
              <strong>Communications:</strong> text messages and audio messages
              you send through the Service, and the metadata of your 1‑to‑1
              calls (participant, start/end time, duration, call outcome). Voice
              and video calls are established peer‑to‑peer over WebRTC; we route
              signaling metadata but we do not record or store the content of
              your calls.
            </li>
            <li>
              <strong>Google Sign‑In data:</strong> if you register or log in
              with Google, we receive your Google account identifier, verified
              email, name and profile picture to create or link your account.
            </li>
          </ul>

          <h3 className="legalH3">b) Information collected automatically</h3>
          <ul className="legalList">
            <li>
              <strong>Device & session data:</strong> a stable device
              identifier, device/model and OS information, and the IP address
              used to reach the Service. We derive an approximate location from
              the IP only to detect suspicious logins (e.g. a sign‑in from a
              different country than your last one) and to protect your account.
            </li>
            <li>
              <strong>Security data:</strong> two‑factor authentication secrets
              (stored encrypted) and backup codes (stored hashed), session
              refresh tokens (rotated on each use, with reuse/replay detection
              and device binding), login‑attempt and lockout records, and audit
              logs of security‑relevant events.
            </li>
            <li>
              <strong>Push tokens:</strong> the notification tokens issued by
              Expo / Firebase Cloud Messaging (Android) and Apple Push
              Notification service (iOS) so we can deliver match, message, like
              and call alerts when the app is in the background.
            </li>
            <li>
              <strong>Cookies & local storage:</strong> on the web we use
              <em> httpOnly</em> cookies for the refresh token and for pending
              2FA / account‑reactivation steps, and browser storage for session
              preferences; on mobile, tokens are kept in the operating system’s
              secure storage. We also use analytics to understand aggregate
              usage.
            </li>
          </ul>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">2. How We Use Your Information</h2>
          <ul className="legalList">
            <li>To create and operate your account and profile.</li>
            <li>
              To provide matchmaking, discovery, messaging, likes and 1‑to‑1
              calls.
            </li>
            <li>
              To send transactional and engagement notifications (new match, new
              message, new like, profile updates, incoming calls).
            </li>
            <li>
              To secure the Service: authentication, fraud and abuse prevention,
              suspicious‑login detection, rate limiting and account recovery.
            </li>
            <li>
              To respond to your requests, support tickets and legal
              obligations.
            </li>
            <li>
              To improve, understand and, where permitted, market the Service.
            </li>
          </ul>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">3. Legal Bases (where applicable)</h2>
          <p className="legalP">
            Depending on your jurisdiction, we rely on: your{" "}
            <strong>consent</strong> (e.g. for biodata, sensitive categories and
            marketing); the <strong>performance of a contract</strong> (to
            deliver the Service you signed up for); and our{" "}
            <strong>legitimate interests</strong> (security, fraud prevention,
            service improvement). You can withdraw consent at any time without
            affecting the lawfulness of processing based on consent before its
            withdrawal.
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">4. How We Share Your Information</h2>
          <p className="legalP">
            We do <strong>not sell</strong> your personal data. We share it only
            with:
          </p>
          <ul className="legalList">
            <li>
              <strong>Service providers</strong> that process data on our behalf
              under contract: hosting and infrastructure (Render),
              push‑notification delivery (Expo, Google FCM, Apple APNs),
              authentication (Google Sign‑In), bot protection on the web
              (Cloudflare Turnstile), email delivery, and IP‑geolocation lookup.
            </li>
            <li>
              <strong>Other users,</strong> only to the extent your profile,
              photos and messages are visible to them through the matching and
              messaging features you use.
            </li>
            <li>
              <strong>Authorities,</strong> where we are legally required to, or
              to protect rights, safety and property.
            </li>
            <li>
              In a <strong>corporate transaction</strong> (merger, acquisition,
              asset sale), with notice and safeguards.
            </li>
          </ul>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">5. Retention</h2>
          <p className="legalP">
            We keep account and profile data while your account is active. When
            you delete your account, it is first <strong>deactivated</strong>{" "}
            and enters a <strong>15‑day grace period</strong> during which you
            can reactivate by signing in (reactivation attempts are capped).
            After the grace period the account is{" "}
            <strong>permanently deleted</strong> and personal data is erased or
            anonymized, except where we must retain limited records for legal,
            security or audit purposes. Backups are purged on a scheduled cycle.
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">6. Security</h2>
          <ul className="legalList">
            <li>
              Passwords hashed with Argon2; 2FA secrets encrypted; backup codes
              hashed.
            </li>
            <li>All traffic encrypted in transit (HTTPS/TLS).</li>
            <li>
              Refresh‑token rotation with replay detection and device binding,
              so a stolen token cannot be reused from an unrecognized device.
            </li>
            <li>
              Rate limiting, honeypot fields and (on the web) Cloudflare
              Turnstile to blunt automated abuse; login lockout after repeated
              failures.
            </li>
            <li>
              Least‑privilege access controls and audit logging for staff.
            </li>
          </ul>
          <p className="legalP">
            No method of transmission or storage is 100% secure. We will notify
            you and any relevant authority of a confirmed data breach where
            required by law.
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">7. Your Rights & Choices</h2>
          <ul className="legalList">
            <li>
              <strong>Access & portability:</strong> view your profile and
              request an export of your data from your account settings.
            </li>
            <li>
              <strong>Rectification:</strong> edit your biodata and photos at
              any time.
            </li>
            <li>
              <strong>Erasure:</strong> delete your account in‑app (with
              password and confirmation‑text verification) or through our web
              deletion page; the 15‑day grace and reactivation rules above
              apply.
            </li>
            <li>
              <strong>Restriction / objection:</strong> limit certain
              processing, or object to processing based on legitimate interests.
            </li>
            <li>
              <strong>Withdraw consent</strong> for optional data (e.g.
              sensitive biodata, marketing) without penalty.
            </li>
            <li>
              <strong>Notifications:</strong> manage or disable push alerts in
              app settings.
            </li>
            <li>
              <strong>Complain:</strong> to a data‑protection authority in your
              jurisdiction.
            </li>
          </ul>
          <p className="legalP">
            To exercise any right, email{" "}
            <a className="legalLink" href={`mailto:${CONTACT_EMAIL}`}>
              {CONTACT_EMAIL}
            </a>
            . We may need to verify your identity first. We respond within the
            timeframes required by applicable law.
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">8. Children</h2>
          <p className="legalP">
            The Service is for adults aged <strong>18 and over</strong>. We do
            not knowingly collect personal data from anyone under 18. If we
            learn a user is under 18, we will delete the account.
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">9. International Transfers</h2>
          <p className="legalP">
            Your data may be processed and stored on servers located outside
            your country of residence (including hosting and push providers).
            Where required, we rely on appropriate safeguards such as standard
            contractual clauses or equivalent mechanisms.
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">10. Third‑Party Links & Services</h2>
          <p className="legalP">
            The Service integrates third‑party features (e.g. Google Sign‑In,
            Cloudflare, push providers). Their own privacy practices apply to
            the data you give them directly; we encourage you to review their
            policies.
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">11. Changes to This Policy</h2>
          <p className="legalP">
            We may update this policy. Material changes will be noticed in‑app
            or by email, and the “Last updated” date above will change.
            Continued use after changes means you accept the revised policy.
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">12. Contact Us</h2>
          <p className="legalP">
            Questions about this policy or your data? Email{" "}
            <a className="legalLink" href={`mailto:${CONTACT_EMAIL}`}>
              {CONTACT_EMAIL}
            </a>{" "}
            or write to [Legal Entity Name], [Registered Address].
          </p>
        </section>
      </div>
    </div>
  );
}
