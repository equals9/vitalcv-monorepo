/**
 * One canonical next action. Every surface (Today, Record, CV, email digest)
 * must call pickNextAction — there is no second ranking anywhere.
 * Deterministic: same record + same clock + same snoozes = same action.
 * No scores, no percentages, no opaque ranking.
 */
import type { ClinicianRecord, EvidenceStatus, IsoDateTime, NextAction } from "./types.ts";

/** Fixed priority bands, lowest first. Documented so a clinician (or Chris)
 *  can always answer "why this, why now" from the band alone. */
export const PRIORITY = {
  drift: 10,            // sources disagree — the record may be wrong
  expiryOverdue: 20,
  expiryWithin30d: 30,
  gapOnlyClinician: 40, // the one gap only she can close
  expiryWithin90d: 50,
  gapOther: 60,
} as const;

export function deriveEvidenceStatus(r: ClinicianRecord): EvidenceStatus {
  if (r.facts.some((f) => f.drift)) return "DRIFT_DETECTED";
  if (r.gaps.length > 0 || r.notChecked.length > 0 || r.facts.length === 0) return "INCOMPLETE";
  return "EVIDENCE_COMPLETE";
}

const DAY = 86_400_000;
export function daysUntil(isoDate: string, now: Date): number {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((Date.parse(isoDate + "T00:00:00Z") - start) / DAY);
}

export type Snoozes = Record<string, IsoDateTime>; // actionId -> snoozedUntil

/** All candidate actions, unsorted. Exported for tests/audit; UI shows one. */
export function deriveActions(r: ClinicianRecord, now: Date, snoozes: Snoozes = {}): NextAction[] {
  const out: NextAction[] = [];
  const snooze = (id: string, canSnooze = true) =>
    ({ snoozedUntil: snoozes[id] ?? null, canSnooze });

  for (const f of r.facts) {
    if (f.drift) {
      const id = `drift:${f.id}`;
      out.push({ id, title: `Check ${f.label.toLowerCase()} — sources disagree`,
        why: f.drift.detail, dueOn: null, effortMinutes: 2, source: f.source,
        href: `/record#${f.id}`, priority: PRIORITY.drift, snooze: snooze(id) });
    }
    if (f.expiresOn) {
      const d = daysUntil(f.expiresOn, now);
      if (d <= 90) {
        const id = `expiry:${f.id}`;
        out.push({ id,
          title: d < 0 ? `${f.label} expired ${-d} day${d === -1 ? "" : "s"} ago`
                       : `${f.label} expires in ${d} day${d === 1 ? "" : "s"}`,
          why: `${f.source.name} lists an expiry of ${f.expiresOn}. Renewal is yours to start; VitalCV only watches the clock.`,
          dueOn: f.expiresOn, effortMinutes: 5, source: f.source, href: `/record#${f.id}`,
          priority: d < 0 ? PRIORITY.expiryOverdue : d <= 30 ? PRIORITY.expiryWithin30d : PRIORITY.expiryWithin90d,
          snooze: snooze(id) });
      }
    }
  }
  for (const g of r.gaps) {
    const id = `gap:${g.id}`;
    out.push({ id, title: `Add ${g.label.toLowerCase()}`, why: g.whyItMatters,
      dueOn: g.dueOn ?? null, effortMinutes: g.effortMinutes, source: g.source,
      href: `/record#gap-${g.id}`,
      priority: g.onlyClinicianCanClose ? PRIORITY.gapOnlyClinician : PRIORITY.gapOther,
      snooze: snooze(id) });
  }
  return out;
}

/** Total order: priority band, then earliest due (undated last in band),
 *  then least effort, then id. The id tie-break makes it fully deterministic. */
export function compareActions(a: NextAction, b: NextAction): number {
  return a.priority - b.priority
    || (a.dueOn ?? "9999-12-31").localeCompare(b.dueOn ?? "9999-12-31")
    || a.effortMinutes - b.effortMinutes
    || a.id.localeCompare(b.id);
}

export interface NextActionResult {
  action: NextAction | null;
  /** When everything is snoozed, say when the first thing returns. */
  nextWakeAt: IsoDateTime | null;
  /** Count only, for "3 more after this" — never a checklist on Today. */
  remaining: number;
}

export function pickNextAction(r: ClinicianRecord, now: Date, snoozes: Snoozes = {}): NextActionResult {
  const all = deriveActions(r, now, snoozes).sort(compareActions);
  const awake = all.filter((a) => !a.snooze.snoozedUntil || new Date(a.snooze.snoozedUntil) <= now);
  if (awake.length) return { action: awake[0]!, nextWakeAt: null, remaining: all.length - 1 };
  const wakes = all.map((a) => a.snooze.snoozedUntil).filter(Boolean).sort();
  return { action: null, nextWakeAt: wakes[0] ?? null, remaining: all.length };
}

/** Snooze is a small mercy, not a dismissal: bounded, and drift/overdue
 *  items come back sooner. Returns the new snooze map (caller persists). */
export function snoozeAction(snoozes: Snoozes, a: NextAction, now: Date, days = 7): Snoozes {
  if (!a.snooze.canSnooze) return snoozes;
  const cap = a.priority <= PRIORITY.expiryOverdue ? 3 : 30;
  const bounded = Math.min(Math.max(days, 1), cap);
  return { ...snoozes, [a.id]: new Date(now.getTime() + bounded * DAY).toISOString() };
}
