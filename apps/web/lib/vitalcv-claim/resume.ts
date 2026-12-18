/**
 * Resume / left-off persistence interface + snooze store.
 * Server-side persistence is the integrator's DB (see db/ draft); this lane
 * defines the contract and the safety rules. Resume state is a pointer,
 * never a payload: no licence numbers, codes, note bodies, or contact
 * destinations may be stored in it.
 */
import type { Door, ResumeState } from "./types.ts";
import type { Snoozes } from "./task-engine.ts";

export interface ResumeStore {
  load(clinicianId: string): Promise<ResumeState | null>;
  save(state: ResumeState): Promise<void>;
  clear(clinicianId: string): Promise<void>;
}
export interface SnoozeStore {
  load(clinicianId: string): Promise<Snoozes>;
  save(clinicianId: string, snoozes: Snoozes): Promise<void>;
}

const DOORS: Door[] = ["today", "record", "cv", "matches"];

/** Validate before persisting or trusting a stored row. Internal hrefs only
 *  (no open redirect), known door, bounded label, opaque step id. */
export function validResumeState(s: unknown): s is ResumeState {
  if (!s || typeof s !== "object") return false;
  const r = s as Record<string, unknown>;
  return typeof r.clinicianId === "string" && r.clinicianId.length > 0
    && DOORS.includes(r.door as Door)
    && typeof r.label === "string" && r.label.length > 0 && r.label.length <= 120
    && typeof r.href === "string" && /^\/(?!\/)[A-Za-z0-9\-._~/#?=&%]*$/.test(r.href)
    && (r.step === undefined || (typeof r.step === "string" && /^[a-z0-9-]{1,64}$/.test(r.step)))
    && typeof r.updatedAt === "string" && !Number.isNaN(Date.parse(r.updatedAt));
}

/** Reference in-memory stores for tests and local review ONLY. Production
 *  must use the DB; these lose state on restart and must be labelled as
 *  such wherever a review environment uses them. */
export class InMemoryResumeStore implements ResumeStore {
  private m = new Map<string, ResumeState>();
  async load(id: string) { const s = this.m.get(id); return s && validResumeState(s) ? s : null; }
  async save(s: ResumeState) {
    if (!validResumeState(s)) throw new Error("Invalid resume state refused.");
    this.m.set(s.clinicianId, s);
  }
  async clear(id: string) { this.m.delete(id); }
}
export class InMemorySnoozeStore implements SnoozeStore {
  private m = new Map<string, Snoozes>();
  async load(id: string) { return this.m.get(id) ?? {}; }
  async save(id: string, s: Snoozes) { this.m.set(id, { ...s }); }
}
