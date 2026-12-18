import Link from "next/link";
import type { Door } from "../../lib/vitalcv-claim/types.ts";

/**
 * Four labelled doors only, after claim (transformation spine).
 * Labels are words, never icon-only; meaning never by colour alone.
 * Matches says Off until the clinician turns it on. No fifth noun here:
 * Consent and Changes live inside Today/Record.
 * Styling: class hooks only — map to the repo's canonical tokens.
 * Do not add a third design system (integration plan, 2026-12-11).
 */
export function FourDoors({ current, matchesOn }: { current: Door; matchesOn: boolean }) {
  const doors: { door: Door; label: string; href: string }[] = [
    { door: "today", label: "Today", href: "/today" },
    { door: "record", label: "Record", href: "/record" },
    { door: "cv", label: "CV", href: "/cv" },
    { door: "matches", label: matchesOn ? "Matches" : "Matches (Off)", href: "/matches" },
  ];
  return (
    <nav aria-label="Your VitalCV" className="vcv-doors">
      <ul>
        {doors.map((d) => (
          <li key={d.door}>
            <Link href={d.href} aria-current={d.door === current ? "page" : undefined}>
              {d.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
