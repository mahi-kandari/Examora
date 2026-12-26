import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import Screen from "../components/Screen";

/* Plain-language Privacy and Terms pages. Honest about what Examora
   actually does: admit-card files are deleted after extraction, the raw
   text read from a card is not stored, and location is only used for
   travel and leave-by estimates. Keep this in step with real behaviour. */

const LAST_UPDATED = "27 December 2026";

interface Section {
  heading: string;
  body: ReactNode;
}

function LegalPage({
  eyebrow,
  title,
  intro,
  sections,
  otherLabel,
  otherTo,
}: {
  eyebrow: string;
  title: ReactNode;
  intro: string;
  sections: Section[];
  otherLabel: string;
  otherTo: string;
}) {
  const navigate = useNavigate();
  return (
    <Screen className="examora-legal-page">
      <div style={{ maxWidth: 680, margin: "0 auto", padding: "28px 20px 64px" }}>
        <button
          type="button"
          onClick={() => navigate(-1)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            border: 0,
            background: "transparent",
            padding: "6px 0",
            color: "var(--examora-ink-secondary, #55555c)",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          <ArrowLeft size={17} aria-hidden="true" /> Back
        </button>
        <header style={{ margin: "18px 0 8px" }}>
          <p className="examora-eyebrow">{eyebrow}</p>
          <h1
            style={{
              margin: "6px 0 10px",
              fontSize: 30,
              lineHeight: 1.15,
              letterSpacing: "-0.03em",
              fontWeight: 400,
            }}
          >
            {title}
          </h1>
          <p style={{ margin: 0, color: "var(--examora-ink-secondary, #55555c)", lineHeight: 1.6 }}>
            {intro}
          </p>
          <p style={{ margin: "10px 0 0", fontSize: 13, color: "var(--examora-ink-muted, #8b8b93)" }}>
            Last updated {LAST_UPDATED}
          </p>
        </header>
        {sections.map((section) => (
          <section key={section.heading} style={{ marginTop: 26 }}>
            <h2 style={{ margin: "0 0 8px", fontSize: 17, fontWeight: 700, letterSpacing: "-0.01em" }}>
              {section.heading}
            </h2>
            <div style={{ color: "var(--examora-ink-secondary, #55555c)", lineHeight: 1.65, fontSize: 15 }}>
              {section.body}
            </div>
          </section>
        ))}
        <p style={{ marginTop: 40, fontSize: 14 }}>
          <Link to={otherTo} style={{ color: "inherit", fontWeight: 600 }}>
            {otherLabel}
          </Link>
        </p>
      </div>
    </Screen>
  );
}

const listStyle = { margin: "8px 0", paddingLeft: 20 } as const;

export function PrivacyPage() {
  return (
    <LegalPage
      eyebrow="PRIVACY"
      title={<>Your data, <strong>plainly</strong></>}
      intro="Examora helps you organise exam days from your admit card. This page explains what we keep, why, and how you can take it with you or delete it."
      otherLabel="Read the Terms instead"
      otherTo="/terms"
      sections={[
        {
          heading: "What we keep",
          body: (
            <ul style={listStyle}>
              <li>Your account: name, email address, and how you sign in (email and password, or Google). Passwords are handled by Firebase Authentication — we never see or store them.</li>
              <li>Your exam plans: exam name, date, reporting and gate-closing times, centre name and address, documents to carry, and the details you confirm after uploading an admit card.</li>
              <li>Your reminder settings, your chosen avatar, and — only if you turn notifications on — a device notification token so reminders can reach this device.</li>
              <li>Your saved starting location on this device, only if you allow location access, so we can estimate travel time and when to leave.</li>
            </ul>
          ),
        },
        {
          heading: "Your admit card",
          body: (
            <p style={{ margin: 0 }}>
              When you upload an admit card, the file is sent to Examora&apos;s server only to read
              the exam details from it. The uploaded file is deleted after extraction, and the raw
              text read from the card is not stored. What stays in your account is the set of exam
              details shown to you for confirmation — check them against your card, because reading
              a photo or PDF is not always perfect. Only upload admit cards that are yours.
            </p>
          ),
        },
        {
          heading: "Location",
          body: (
            <p style={{ margin: 0 }}>
              Location is optional. If you allow it, your current or saved starting point is used to
              estimate the journey to your exam centre and your leave-by time. Centre addresses are
              looked up using OpenStreetMap services (Nominatim for place lookup, OSRM for routes),
              which means the centre address or coordinates — not your identity — are sent to those
              services. Tapping a directions link opens Google Maps, where Google&apos;s own privacy
              policy applies. You can withdraw location permission in your browser at any time;
              Examora still works without it.
            </p>
          ),
        },
        {
          heading: "Notifications",
          body: (
            <p style={{ margin: 0 }}>
              Reminders are sent through Firebase Cloud Messaging if you allow notifications.
              Reminder records are kept in your account so you can see them in the app. You can
              change reminder settings, quiet hours, or turn notifications off in Profile, and
              withdraw the browser permission at any time.
            </p>
          ),
        },
        {
          heading: "Services we rely on",
          body: (
            <ul style={listStyle}>
              <li>Firebase (Google): sign-in, database, and notification delivery.</li>
              <li>OpenStreetMap Nominatim and OSRM: centre lookup and route estimates.</li>
              <li>Google Maps: only when you tap a directions link.</li>
            </ul>
          ),
        },
        {
          heading: "How long we keep it",
          body: (
            <p style={{ margin: 0 }}>
              Your exam plans, reminders, and profile stay in your account until you delete them.
              Deleting your account from Profile permanently deletes your notifications, exam
              plans, profile, and sign-in. This cannot be undone. On-device caches (such as your
              saved starting point and route estimates) are cleared when you sign out or delete
              your account.
            </p>
          ),
        },
        {
          heading: "Your choices",
          body: (
            <ul style={listStyle}>
              <li>Export: download a copy of your profile, exam plans, and notifications as a JSON file from Profile.</li>
              <li>Correct: check and fix extracted details when you confirm an exam; if something is wrong later, delete that exam plan and add it again.</li>
              <li>Delete: delete individual exam plans, or your whole account and its data, from Profile.</li>
              <li>Permissions: location and notifications can be withdrawn in your browser settings at any time.</li>
            </ul>
          ),
        },
        {
          heading: "What we don't do",
          body: (
            <p style={{ margin: 0 }}>
              We don&apos;t sell your data, and we don&apos;t use your admit cards or exam plans for
              advertising. If this policy changes in a way that matters, we will update this page
              and the date above.
            </p>
          ),
        },
      ]}
    />
  );
}

export function TermsPage() {
  return (
    <LegalPage
      eyebrow="TERMS"
      title={<>Using <strong>Examora</strong></>}
      intro="These terms cover using Examora to plan your exam days. They are short on purpose — please read the part about checking your admit card."
      otherLabel="Read the Privacy Policy instead"
      otherTo="/privacy"
      sections={[
        {
          heading: "Your account",
          body: (
            <p style={{ margin: 0 }}>
              You are responsible for your account and for keeping your sign-in details to yourself.
              Use an email address you can access, and only upload admit cards that belong to you.
              You can delete your account and its data at any time from Profile.
            </p>
          ),
        },
        {
          heading: "Always check your admit card",
          body: (
            <p style={{ margin: 0 }}>
              Examora reads details from the card you upload and organises them into a plan. Reading
              a photo or PDF can go wrong, and exam authorities can change timings or centres after
              issuing a card. Examora is not an official source: your admit card and your exam
              authority&apos;s notices are. Confirm the date, reporting time, gate-closing time,
              centre, and documents against them before you travel.
            </p>
          ),
        },
        {
          heading: "Reminders and travel estimates",
          body: (
            <p style={{ margin: 0 }}>
              Reminders, leave-by times, and route estimates are a helpful nudge, not a guarantee.
              Notifications can be delayed or blocked by your device, and travel times change with
              traffic and weather. Plan your own buffer for exam morning.
            </p>
          ),
        },
        {
          heading: "Fair use",
          body: (
            <p style={{ margin: 0 }}>
              Don&apos;t misuse Examora: no uploading other people&apos;s documents, no trying to access
              another person&apos;s account or data, and no using the service in a way that breaks it
              for others. We may suspend accounts that do.
            </p>
          ),
        },
        {
          heading: "Availability",
          body: (
            <p style={{ margin: 0 }}>
              Examora is provided as-is. We work to keep it running and your plans available, but we
              can&apos;t promise it will always be reachable, and features may change. Keep your admit
              card itself safe — Examora is a planner, not a replacement for it.
            </p>
          ),
        },
        {
          heading: "Other services",
          body: (
            <p style={{ margin: 0 }}>
              Sign-in, storage, and notifications run on Firebase; centre lookup and routes use
              OpenStreetMap services; directions links open Google Maps. Those services have their
              own terms and privacy policies.
            </p>
          ),
        },
        {
          heading: "Changes to these terms",
          body: (
            <p style={{ margin: 0 }}>
              If these terms change in a way that matters, we will update this page and the date
              above. Continuing to use Examora after a change means you accept the updated terms.
              How your data is handled is explained in the{" "}
              <Link to="/privacy" style={{ color: "inherit", fontWeight: 600 }}>Privacy Policy</Link>.
            </p>
          ),
        },
      ]}
    />
  );
}
