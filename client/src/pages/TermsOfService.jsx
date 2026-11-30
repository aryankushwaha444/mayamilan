// src/pages/TermsOfService.jsx
// TEMPLATE — have a qualified lawyer review before publishing.
// Content-only page; mount like About.jsx / Safety.jsx so it inherits your
// Navbar/Footer layout. This route MUST be public (no auth guard).
import SEO from "../components/SEO"; // adjust props to your SEO component if needed
import "../styles/pages/legal.css";

const CONTACT_EMAIL = "info@aaryankushawaha.com";

export default function TermsOfService() {
  return (
    <div className="legalPage">
      <SEO
        title="Terms of Service — Maya Milan"
        description="The terms that govern your use of Maya Milan, including eligibility, acceptable use, content licensing, moderation, disclaimers and liability."
      />
      <div className="legalInner">
        <header className="legalHeader">
          <span className="legalKicker">Legal</span>
          <h1 className="legalTitle">Terms of Service</h1>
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
          These Terms (“Terms”) govern your use of the Maya Milan website and
          mobile apps (the “Service”), operated by [Legal Entity Name] (“we”,
          “us”, “our”). By creating an account or using the Service you agree to
          these Terms and to our Privacy Policy. If you do not agree, do not use
          the Service.
        </p>

        <section className="legalSection">
          <h2 className="legalH2">1. Eligibility</h2>
          <ul className="legalList">
            <li>
              You must be at least <strong>18 years old</strong> and legally
              able to enter into a binding contract.
            </li>
            <li>
              You must provide accurate, truthful biodata and may maintain only
              one account. Impersonation or misrepresented profiles are
              prohibited.
            </li>
            <li>
              You are responsible for keeping your login credentials
              confidential and for all activity under your account. Enabling
              two‑factor authentication is strongly recommended.
            </li>
          </ul>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">2. Your Content & License to Us</h2>
          <p className="legalP">
            You own the photos, biodata, messages and audio you submit (“Your
            Content”). You grant us a non‑exclusive, worldwide, royalty‑free
            license to host, store, display, process and transmit Your Content
            solely to operate the Service (matching, messaging, calls,
            notifications) and to comply with these Terms. You warrant that You
            are 18+, that You have the rights to submit the content, and that it
            is truthful and lawful. You may remove Your Content or delete Your
            account at any time.
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">3. Acceptable Use</h2>
          <p className="legalP">You agree not to:</p>
          <ul className="legalList">
            <li>
              Create fake, misleading or duplicate accounts, or pose as another
              person.
            </li>
            <li>
              Harass, threaten, defame, sexually exploit, or abuse any user;
              solicit or exchange illegal or adult content involving anyone
              under 18.
            </li>
            <li>
              Use the Service for fraud, scams, money laundering, solicitation,
              or any unlawful purpose.
            </li>
            <li>
              Upload malware, attempt to breach or circumvent security controls
              (including rate limits, honeypots and bot protection), scrape,
              crawl for data harvesting, or reverse‑engineer the Service.
            </li>
            <li>
              Spam, send bulk or automated messages, or misuse notifications.
            </li>
            <li>
              Infringe anyone’s intellectual property, privacy or other rights.
            </li>
          </ul>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">4. Matches, Communication & Safety</h2>
          <ul className="legalList">
            <li>
              Maya Milan facilitates introductions only. We do{" "}
              <strong>not</strong> guarantee any match, relationship, marriage,
              or the accuracy or conduct of any user.
            </li>
            <li>
              You interact with other users at Your own risk. Verify identities,
              meet in public places, and never send money or share financial
              details with someone You have not met and trusted.
            </li>
            <li>
              Use the in‑app <strong>block</strong> and <strong>report</strong>{" "}
              tools for any unsafe or inappropriate behavior, and review our
              Safety guidance.
            </li>
          </ul>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">5. Moderation, Suspension & Termination</h2>
          <p className="legalP">
            We may review, restrict, remove content, and suspend, ban or delete
            accounts that violate these Terms, are harmful, or are required by
            law. You may delete Your account at any time; deletion first
            deactivates the account for a <strong>15‑day grace period</strong>{" "}
            (reactivation attempts are limited) after which it is permanently
            removed. We may also terminate or modify the Service, in whole or in
            part, with or without notice where permitted by law.
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">6. Paid Features</h2>
          <p className="legalP">
            Any paid or premium features, coins or subscriptions are governed by
            the additional terms and the refund/subscription rules presented at
            the point of purchase (including app‑store policies where purchases
            are made in‑app).
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">7. Intellectual Property</h2>
          <p className="legalP">
            The Service, including its software, design, branding and non‑user
            content, is owned by us or our licensors and protected by law.
            Except for the license You grant in Section 2 and the limited right
            to use the Service, You acquire no ownership or
            intellectual‑property rights in it.
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">8. Disclaimers</h2>
          <p className="legalP">
            The Service is provided “as is” and “as available”. To the maximum
            extent permitted by law, we disclaim all warranties, express or
            implied, including merchantability, fitness for a particular
            purpose, non‑infringement, accuracy of user content, uninterrupted
            availability, and any guarantee of safety, matches or outcomes.
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">9. Limitation of Liability</h2>
          <p className="legalP">
            To the maximum extent permitted by law, we are not liable for any
            indirect, incidental, special, consequential or punitive damages, or
            for any loss arising from Your use of, or inability to use, the
            Service, or from Your interactions with other users. Our total
            liability for any claim under these Terms is limited to the greater
            of the amount You paid us in the preceding twelve months or
            [currency + cap], except where a higher limit is mandated by law.
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">10. Indemnity</h2>
          <p className="legalP">
            You will defend, indemnify and hold us harmless from claims,
            liabilities and expenses (including reasonable legal fees) arising
            from Your Content, Your misuse of the Service, or Your violation of
            these Terms or of any third‑party right.
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">11. Privacy</h2>
          <p className="legalP">
            Our handling of personal data is described in the Privacy Policy,
            which forms part of these Terms.
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">12. Changes to These Terms</h2>
          <p className="legalP">
            We may update these Terms. Material changes will be noticed in‑app
            or by email and the date above will change. Continued use after
            changes means You accept the revised Terms.
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">13. Governing Law & Disputes</h2>
          <p className="legalP">
            These Terms are governed by the laws of [Jurisdiction / Country],
            without regard to conflict‑of‑law rules. The parties will first
            attempt to resolve disputes amicably; failing that, disputes will be
            subject to the exclusive jurisdiction of the courts of [Jurisdiction
            / City], except where mandatory consumer law provides otherwise. If
            any provision is unenforceable, the remainder stays in effect.
          </p>
        </section>

        <section className="legalSection">
          <h2 className="legalH2">14. Entire Agreement & Contact</h2>
          <p className="legalP">
            These Terms, together with the Privacy Policy, are the entire
            agreement between You and us regarding the Service. Questions? Email{" "}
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
