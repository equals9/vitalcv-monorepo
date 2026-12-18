/**
 * Next.js route factories. The repo's real DB/Clerk wiring was not available
 * to this lane, so dependencies are injected instead of invented.
 * README shows the exact 4-line page.tsx for /today and /record.
 * Every private read: session -> claim registry binding -> load by
 * clinicianId. No client-supplied NPI or clinicianId is ever trusted.
 */
import { redirect } from "next/navigation";
import { requireSession } from "../../lib/vitalcv-claim/auth.ts";
import type { AuthProvider } from "../../lib/vitalcv-claim/auth.ts";
import type { ClaimRegistry } from "../../lib/vitalcv-claim/claim.ts";
import type { ResumeStore, SnoozeStore } from "../../lib/vitalcv-claim/resume.ts";
import { snoozeAction, deriveActions } from "../../lib/vitalcv-claim/task-engine.ts";
import { buildRecord, buildToday } from "../../lib/vitalcv-claim/today.ts";
import type { ClinicianRecord, ConsentSummary, RecordChange } from "../../lib/vitalcv-claim/types.ts";
import { RecordView } from "./RecordView.tsx";
import { TodayView } from "./TodayView.tsx";

export interface ClinicianRouteDeps {
  auth: AuthProvider;
  registry: ClaimRegistry;
  loadRecord(clinicianId: string): Promise<ClinicianRecord>;
  loadConsent(clinicianId: string): Promise<ConsentSummary>;
  loadChanges(clinicianId: string): Promise<RecordChange[]>;
  resume: ResumeStore;
  snoozes: SnoozeStore;
  now?: () => Date;
  /** A real "use server" action from the integrator's actions.ts that calls
   *  handleSnooze(deps, formData). Not defined inline here: Next server
   *  actions must not close over unserialisable dependency objects. */
  snoozeAction?: (formData: FormData) => Promise<void>;
}

async function claimed(d: ClinicianRouteDeps) {
  const session = await requireSession(d.auth).catch(() => redirect("/sign-in"));
  const claim = await d.registry.findByUserId(session.userId);
  if (!claim) redirect("/begin"); // preview/claim entry; never a private shell
  return claim;
}

export function makeTodayPage(d: ClinicianRouteDeps) {
  return async function TodayPage() {
    const claim = await claimed(d);
    const now = (d.now ?? (() => new Date()))();
    const [record, consent, changes, leftOff, snoozes] = await Promise.all([
      d.loadRecord(claim.clinicianId), d.loadConsent(claim.clinicianId),
      d.loadChanges(claim.clinicianId), d.resume.load(claim.clinicianId),
      d.snoozes.load(claim.clinicianId),
    ]);
    return <TodayView model={buildToday({ record, consent, changes, leftOff, snoozes, now })} onSnooze={d.snoozeAction} />;
  };
}

export function makeRecordPage(d: ClinicianRouteDeps) {
  return async function RecordPage() {
    const claim = await claimed(d);
    const [record, consent] = await Promise.all([
      d.loadRecord(claim.clinicianId), d.loadConsent(claim.clinicianId)]);
    return <RecordView model={buildRecord(record)} matchesOn={consent.matchesOn} />;
  };
}

/** Call from a "use server" action. Re-authorizes; client sends only an id. */
export async function handleSnooze(d: ClinicianRouteDeps, formData: FormData) {
  const c = await claimed(d);
  const at = (d.now ?? (() => new Date()))();
  const [rec, current] = await Promise.all([d.loadRecord(c.clinicianId), d.snoozes.load(c.clinicianId)]);
  const action = deriveActions(rec, at, current).find((a) => a.id === String(formData.get("actionId")));
  if (action) await d.snoozes.save(c.clinicianId, snoozeAction(current, action, at));
}
