/**
 * Cover / preview copy in one place, so claims can be audited in one read.
 * No selling copy, no statistics, no partner implication, no bare
 * verification claim. Critical words (consent, identity, fees, exact
 * statuses) stay complete.
 */
export const VITALCV_COPY = {
  wordmark: "VitalCV",
  headline:
    "Your clinician record, CV, and career deadlines — in one private place.",
  mechanism:
    "VitalCV gathers your public professional information, shows where every fact came from, and tells you the one thing to do next.",
  microtrust:
    "Free for clinicians · Employers can't see you unless you turn Matches on.",
  primaryAction: "See my record",
  returningAction: "I already have VitalCV",
  outcomes: [
    {
      title: "Informed",
      line: "Know what public systems show about you, and where each fact came from.",
    },
    {
      title: "Updated",
      line: "Hear about deadlines and changes before they become problems.",
    },
    {
      title: "In order",
      line: "Keep one reusable CV current instead of rebuilding it each time.",
    },
  ],
  steps: [
    "Preview public information.",
    "Prove it is you.",
    "Get one next action.",
  ],
  npiIsNotAPassword:
    "Your NPI finds public information. It is public, so it cannot prove identity — claiming your record requires stronger proof.",
  boundary:
    "VitalCV organizes evidence and provenance. Hiring, credentialing, and privileging decisions stay with the organizations responsible for them.",
  money: "Free for clinicians. Employers pay only when a clinician starts.",
  privacy:
    "Private by default. Employers cannot see you unless you turn Matches on and choose to share.",
  previewBoundary:
    "Public preview — not your private VitalCV record yet. No account has been created and nobody has been notified.",
  notNow:
    "Not now. No private record, reminder, or account has been created.",
} as const;
