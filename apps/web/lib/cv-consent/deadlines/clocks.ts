/**
 * Deadline clocks with exact next steps, and reminder scheduling that never
 * fakes a send.
 *
 * Honesty rules:
 * - A clock exists only where a date exists on the record (a volatile line's
 *   stated expiry) or the clinician/operator entered one. Lines with no
 *   stated expiry are returned as unknowns, not given an invented date.
 * - Exact steps, owners, official destinations, and consequences come from
 *   a sourced rule passed in (the California rules lane owns that content).
 *   With no rule, the next step says so and points at the named source —
 *   this module does not author regulatory advice.
 * - VitalCV never absorbs another body's authority: owner is on every clock.
 * - Email is an interface. No provider, no opt-in, or no provider message
 *   id means NOT sent, and the result says which. Reminders are idempotent
 *   by key, and a missed cascade sends only the most recent reminder, not five.
 */
import type { CvSectionId, RecordLine } from "../cv/model";
import { addDays, datePart, daysBetween } from "../shared/dates";

export interface DeadlineRule {
  id: string;
  name: string;
  owner: string;
  officialDestination: { name: string; url: string | null };
  /** Exact, sourced steps. Empty is allowed and surfaces as "not established". */
  nextSteps: string[];
  documentsToHaveReady?: string[];
  consequence?: string | null;
  lastCheckedAt?: string | null;
  match: { lineIds?: string[]; sections?: CvSectionId[]; sources?: string[] };
}

export interface Deadline {
  id: string;
  clinicianId: string;
  label: string;
  owner: string;
  dueDate: string;
  daysUntil: number;
  state: "overdue" | "due_soon" | "upcoming";
  source: string;
  lineId: string | null;
  nextSteps: string[];
  stepsEstablished: boolean;
  documentsToHaveReady: string[];
  officialDestination: { name: string; url: string | null } | null;
  consequence: string | null;
}

export interface ExplicitDeadline {
  id: string; label: string; owner: string; dueDate: string;
  source: string; nextSteps: string[]; consequence?: string | null;
}

function ruleFor(line: RecordLine, rules: DeadlineRule[]): DeadlineRule | null {
  return rules.find((r) =>
    r.match.lineIds?.includes(line.id) ||
    (r.match.sections?.includes(line.section) &&
      (!r.match.sources || r.match.sources.includes(line.source)))) ?? null;
}

export function buildDeadlines(i: {
  clinicianId: string;
  recordLines: RecordLine[];
  rules?: DeadlineRule[];
  explicit?: ExplicitDeadline[];
  today: string;
  dueSoonDays?: number;
}): { deadlines: Deadline[]; unknownExpiry: { lineId: string; label: string; source: string }[] } {
  const today = datePart(i.today);
  const soon = i.dueSoonDays ?? 45;
  const state = (d: number): Deadline["state"] => d < 0 ? "overdue" : d <= soon ? "due_soon" : "upcoming";
  const deadlines: Deadline[] = [];
  const unknownExpiry: { lineId: string; label: string; source: string }[] = [];

  for (const line of i.recordLines.filter((l) => l.layer === "volatile_present")) {
    if (!line.expiryDate) {
      unknownExpiry.push({ lineId: line.id, label: line.title, source: line.source });
      continue;
    }
    const rule = ruleFor(line, i.rules ?? []);
    const due = datePart(line.expiryDate);
    deadlines.push({
      id: `clock:${line.id}`, clinicianId: i.clinicianId,
      label: rule?.name ?? `${line.title} expiry`,
      owner: rule?.owner ?? line.issuer ?? line.source,
      dueDate: due, daysUntil: daysBetween(today, due), state: state(daysBetween(today, due)),
      source: line.source, lineId: line.id,
      nextSteps: rule?.nextSteps.length ? rule.nextSteps
        : [`Exact renewal steps are not established in VitalCV yet. Go to the official source — ${line.issuer ?? line.source} — and follow its renewal path. VitalCV will re-collect the line afterward.`],
      stepsEstablished: Boolean(rule?.nextSteps.length),
      documentsToHaveReady: rule?.documentsToHaveReady ?? [],
      officialDestination: rule?.officialDestination ?? (line.sourceUrl ? { name: line.source, url: line.sourceUrl } : null),
      consequence: rule?.consequence ?? null,
    });
  }
  for (const x of i.explicit ?? []) {
    const due = datePart(x.dueDate);
    deadlines.push({
      id: x.id, clinicianId: i.clinicianId, label: x.label, owner: x.owner,
      dueDate: due, daysUntil: daysBetween(today, due), state: state(daysBetween(today, due)),
      source: x.source, lineId: null, nextSteps: x.nextSteps,
      stepsEstablished: x.nextSteps.length > 0, documentsToHaveReady: [],
      officialDestination: null, consequence: x.consequence ?? null,
    });
  }
  deadlines.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.label.localeCompare(b.label));
  return { deadlines, unknownExpiry };
}

/** The next three clocks, not the whole calendar. */
export const nextClocks = (d: Deadline[], n = 3): Deadline[] => d.slice(0, n);

export const DEFAULT_REMINDER_OFFSETS = [90, 30, 7, 1, 0];

export interface ScheduledReminder {
  key: string; deadlineId: string; clinicianId: string;
  offsetDays: number; sendOn: string; dueDate: string; label: string;
}

export function scheduledReminders(d: Deadline, offsets = DEFAULT_REMINDER_OFFSETS): ScheduledReminder[] {
  return [...new Set(offsets)].sort((a, b) => b - a).map((offsetDays) => ({
    key: `${d.id}:${d.dueDate}:${offsetDays}`, deadlineId: d.id, clinicianId: d.clinicianId,
    offsetDays, sendOn: addDays(d.dueDate, -offsetDays), dueDate: d.dueDate, label: d.label,
  }));
}

/**
 * Due now: per deadline only the most recent unsent reminder whose day has
 * arrived. A clinician who joins 3 days before expiry gets one reminder,
 * not the 90/30/7 cascade. Overdue deadlines keep their day-0 reminder due.
 */
export function dueReminders(
  deadlines: Deadline[], today: string, alreadySentKeys: Iterable<string>,
  offsets = DEFAULT_REMINDER_OFFSETS,
): ScheduledReminder[] {
  const sent = new Set(alreadySentKeys);
  const t = datePart(today);
  const out: ScheduledReminder[] = [];
  for (const d of deadlines) {
    // The latest arrived reminder supersedes every earlier one, sent or not:
    // marking it sent can never resurrect the 90-day reminder next run.
    const latest = scheduledReminders(d, offsets)
      .filter((r) => r.sendOn <= t)
      .sort((a, b) => b.sendOn.localeCompare(a.sendOn))[0];
    if (latest && !sent.has(latest.key)) out.push(latest);
  }
  return out;
}

export interface EmailProvider {
  name: string;
  send(msg: { to: string; subject: string; text: string; idempotencyKey: string }):
    Promise<{ providerMessageId: string }>;
}

export type DispatchResult =
  | { key: string; status: "sent"; provider: string; providerMessageId: string }
  | { key: string; status: "blocked_no_provider" | "blocked_no_opt_in" | "blocked_no_address" }
  | { key: string; status: "failed"; error: string };

export function reminderEmail(r: ScheduledReminder, d: Deadline): { subject: string; text: string } {
  return {
    subject: `${d.label} — due ${d.dueDate}`,
    text: [
      `${d.label} is due ${d.dueDate} (${d.daysUntil < 0 ? `${-d.daysUntil} days overdue` : `in ${d.daysUntil} days`}). Owner: ${d.owner}. Source: ${d.source}.`,
      d.consequence ? `Consequence, as sourced: ${d.consequence}` : null,
      "Exact next steps:",
      ...d.nextSteps.map((s, n) => `${n + 1}. ${s}`),
      d.officialDestination ? `Official destination: ${d.officialDestination.name}${d.officialDestination.url ? ` — ${d.officialDestination.url}` : ""}` : null,
      "VitalCV collected this date from the source named above; the owner named above decides renewal.",
    ].filter(Boolean).join("\n"),
  };
}

/** Sends only through a real provider, only with opt-in, only counts a returned id. */
export async function dispatchReminders(i: {
  reminders: ScheduledReminder[];
  deadlines: Deadline[];
  to: string | null;
  optedIn: boolean;
  provider?: EmailProvider | null;
}): Promise<DispatchResult[]> {
  const byId = new Map(i.deadlines.map((d) => [d.id, d]));
  const results: DispatchResult[] = [];
  for (const r of i.reminders) {
    if (!i.optedIn) { results.push({ key: r.key, status: "blocked_no_opt_in" }); continue; }
    if (!i.to) { results.push({ key: r.key, status: "blocked_no_address" }); continue; }
    if (!i.provider) { results.push({ key: r.key, status: "blocked_no_provider" }); continue; }
    const d = byId.get(r.deadlineId);
    if (!d) { results.push({ key: r.key, status: "failed", error: "Deadline no longer exists." }); continue; }
    try {
      const { providerMessageId } = await i.provider.send({
        to: i.to, ...reminderEmail(r, d), idempotencyKey: r.key,
      });
      results.push(providerMessageId
        ? { key: r.key, status: "sent", provider: i.provider.name, providerMessageId }
        : { key: r.key, status: "failed", error: "Provider returned no message id; not counted as sent." });
    } catch (err) {
      results.push({ key: r.key, status: "failed", error: err instanceof Error ? err.message : String(err) });
    }
  }
  return results;
}
