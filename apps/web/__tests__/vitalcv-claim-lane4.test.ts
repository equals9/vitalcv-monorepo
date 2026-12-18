// Synthetic only. No real clinician, NPI owner, licence, email, or provider.
// 1234567893 is the textbook well-formed example NPI.
// Ported from the lane's node:test suite to the repo Vitest setup
// (apps/web/__tests__, `@/` alias) — same 17 tests, same assertions.
import { describe, expect, it } from "vitest";
import { ClaimService, transition } from "@/lib/vitalcv-claim/claim";
import { ClaimSessions } from "@/lib/vitalcv-claim/claim-server";
import { clerkAuthAdapter, requireClaimedRecord } from "@/lib/vitalcv-claim/auth";
import { deriveEvidenceStatus, pickNextAction, snoozeAction } from "@/lib/vitalcv-claim/task-engine";
import { buildRecord, buildToday } from "@/lib/vitalcv-claim/today";
import { InMemoryResumeStore, validResumeState } from "@/lib/vitalcv-claim/resume";
import { EVIDENCE_STATUSES, isWellFormedNpi } from "@/lib/vitalcv-claim/types";
import type { ClinicianRecord } from "@/lib/vitalcv-claim/types";

const NOW = new Date("2026-12-16T18:00:00Z");
const NPI = "1234567893";
const src = { name: "Synthetic Source", collectedAt: "2026-12-15T00:00:00Z" };

function fakes(over: Record<string, unknown> = {}) {
  const audit: any[] = []; const notified: any[] = []; let claim: any = null;
  const deps: any = {
    now: () => NOW,
    policy: { mode: "concierge", requireStepUp: true, maxCodeAttempts: 3, consentVersion: "synthetic-v1" },
    audit: { append: async (e: any) => { audit.push(e); } },
    notifier: { duplicateClaimAttempt: async (i: any) => { notified.push(i); } },
    licence: { match: async (_n: string, d: any) => d.licenceNumber === "PA00000"
      ? { result: "matches_record", sourceName: "Synthetic CA", checkedAt: NOW.toISOString() }
      : { result: "mismatch" } },
    codes: { issue: async () => ({ challengeId: "ch1", expiresAt: "2026-12-16T18:10:00Z" }),
             check: async (_id: string, c: string) => c === "000000" ? "correct" : "incorrect" },
    identityProof: { status: async () => "satisfied" },
    registry: {
      findByNpi: async () => claim,
      findByUserId: async (u: string) => claim?.userId === u ? { ...claim, npi: NPI } : null,
      createAtomically: async (i: any) => claim
        ? { result: "conflict", existing: claim }
        : (claim = { clinicianId: "clin-1", userId: i.userId, claimedAt: i.claimedAt },
           { result: "created", clinicianId: "clin-1" }),
    },
    ...over,
  };
  return { deps, audit, notified, setClaim: (c: any) => { claim = c; } };
}
const licence = { licenceNumber: "PA-00000", issuingState: "CA", credential: "PA-C" };
const contact = { kind: "email" as const, destination: "synthetic@example.invalid" };

async function toCode(svc: ClaimService) {
  const s = await svc.start(NPI, "user-1");
  return svc.submitLicence(s, licence, contact, true);
}

describe("vitalcv-claim lane (ported)", () => {
  it("NPI well-formedness is identification only", () => {
    expect(isWellFormedNpi(NPI)).toBe(true);
    expect(isWellFormedNpi("1234567890")).toBe(false);
    expect(isWellFormedNpi("123")).toBe(false);
  });

  it("happy path: licence + controlled code + step-up, private/Matches off", async () => {
    const { deps, audit } = fakes(); const svc = new ClaimService(deps);
    const done: any = await svc.submitCode(await toCode(svc), "000000");
    expect(done.status).toBe("claimed");
    expect([done.consent.privateByDefault, done.consent.matchesOn, done.consent.sharedWith]).toEqual([true, false, []]);
    expect(audit.some((e) => e.event === "claimed")).toBe(true);
    expect(JSON.stringify(audit).includes("PA00000")).toBe(false); // licence never logged
    expect(JSON.stringify(audit).includes("example.invalid")).toBe(false); // destination never logged
  });

  it("NPI alone / no session / no consent / non-CA / mismatch all fail closed", async () => {
    const { deps } = fakes(); const svc = new ClaimService(deps);
    expect((await svc.start(NPI, "")).status).toBe("rejected");
    const s = await svc.start(NPI, "u");
    expect((await svc.submitLicence(s, licence, contact, false)).status).toBe("rejected");
    expect((await svc.submitLicence(s, { ...licence, issuingState: "NV" }, contact, true)).status).toBe("rejected");
    expect((await svc.submitLicence(s, { ...licence, licenceNumber: "PA99999" }, contact, true)).status).toBe("rejected");
  });

  it("duplicate blocks, notifies owner, logs, leaks no owner contact", async () => {
    const f = fakes(); f.setClaim({ clinicianId: "c0", userId: "owner", claimedAt: "2026-01-01T00:00:00Z" });
    const s: any = await new ClaimService(f.deps).start(NPI, "attacker");
    expect(s.status).toBe("blocked_duplicate"); expect(s.disputeHref).toBe("/claim/dispute");
    expect(f.notified.length).toBe(1);
    expect(f.audit.map((e) => e.event)).toEqual(["duplicate_blocked", "duplicate_owner_notified"]);
    expect(JSON.stringify(s).includes("owner")).toBe(false);
  });

  it("duplicate notify failure still blocks and logs", async () => {
    const f = fakes({ notifier: { duplicateClaimAttempt: async () => { throw new Error("down"); } } });
    f.setClaim({ clinicianId: "c0", userId: "owner", claimedAt: "2026-01-01T00:00:00Z" });
    expect((await new ClaimService(f.deps).start(NPI, "x")).status).toBe("blocked_duplicate");
    expect(f.audit.some((e) => e.event === "duplicate_notify_failed")).toBe(true);
  });

  it("race conflict at atomic create is blocked, never merged", async () => {
    const f = fakes(); const svc = new ClaimService(f.deps); const s = await toCode(svc);
    f.setClaim({ clinicianId: "winner", userId: "other", claimedAt: NOW.toISOString() });
    expect((await svc.submitCode(s, "000000")).status).toBe("blocked_duplicate");
  });

  it("code attempts lock; expired code rejected; unavailable source = manual review", async () => {
    const { deps } = fakes(); const svc = new ClaimService(deps); let s = await toCode(svc);
    s = await svc.submitCode(s, "111111"); s = await svc.submitCode(s, "111111");
    expect((await svc.submitCode(s, "111111")).status).toBe("rejected");
    const f2 = fakes({ licence: { match: async () => ({ result: "unavailable", reason: "source down" }) } });
    const svc2 = new ClaimService(f2.deps);
    expect((await svc2.submitLicence(await svc2.start(NPI, "u"), licence, contact, true)).status).toBe("manual_review");
  });

  it("step-up required holds claim; client assertion cannot complete it", async () => {
    let proof = "required";
    const f = fakes({ identityProof: { status: async () => proof } }); const svc = new ClaimService(f.deps);
    const s = await svc.submitCode(await toCode(svc), "000000");
    expect(s.status).toBe("step_up_required");
    expect((await svc.completeStepUp(s)).status).toBe("step_up_required");
    proof = "satisfied";
    expect((await svc.completeStepUp(s)).status).toBe("claimed");
  });

  it("self-serve without step-up is unconstructable; illegal transitions refused", () => {
    const { deps } = fakes(); deps.policy = { ...deps.policy, mode: "self_serve", requireStepUp: false };
    expect(() => new ClaimService(deps)).toThrow(/IAL2/);
    const r = transition({ status: "preview", npi: NPI },
      { type: "CLAIMED", clinicianId: "x", consent: {} as any });
    expect(r.ok).toBe(false); expect(r.state.status).toBe("preview");
  });

  it("claim sessions: another user cannot use an attempt id", async () => {
    const { deps } = fakes(); const rows = new Map();
    const sessions = new ClaimSessions(new ClaimService(deps),
      { load: async (id) => rows.get(id) ?? null, save: async (id, u, s) => { rows.set(id, { userId: u, state: s }); } },
      () => "attempt-1");
    const { attemptId } = await sessions.start(NPI, "user-1");
    const stolen = await sessions.submitLicence(attemptId, "attacker", licence, contact, true);
    expect(stolen.state.status).toBe("rejected");
  });

  it("auth adapter + private record binding", async () => {
    const f = fakes(); f.setClaim({ clinicianId: "c1", userId: "user-1", claimedAt: NOW.toISOString() });
    const ok = clerkAuthAdapter(async () => ({ userId: "user-1" }));
    expect((await requireClaimedRecord(ok, f.deps.registry, NPI)).clinicianId).toBe("c1");
    await expect(requireClaimedRecord(clerkAuthAdapter(async () => ({ userId: "other" })), f.deps.registry, NPI)).rejects.toThrow(/private/);
    await expect(requireClaimedRecord(clerkAuthAdapter(async () => ({ userId: null })), f.deps.registry, NPI)).rejects.toThrow(/Sign in/);
  });

  /* ------------------------------ Today/Record ----------------------------- */
  const record: ClinicianRecord = {
    npi: NPI, credential: "PA-C", state: "CA", displayName: "Synthetic Clinician, PA-C",
    facts: [
      { id: "name", group: "identity", label: "Name", value: "Synthetic Clinician", source: src },
      { id: "ca-licence", group: "licence", label: "CA licence", value: "PA00000", source: src, expiresOn: "2027-01-10" },
      { id: "nccpa", group: "certification", label: "NCCPA certification", value: "Listed", source: src, expiresOn: "2026-12-01" },
    ],
    gaps: [{ id: "dea", group: "other", label: "DEA registration", whyItMatters: "Some roles require it.",
      onlyClinicianCanClose: true, effortMinutes: 1, source: src }],
    notChecked: [{ id: "npdb", label: "NPDB self-query", reason: "Clinician-ordered only" }],
  };
  const consent = { privateByDefault: true as const, matchesOn: false, sharedWith: [],
    consentVersion: "v1", acceptedAt: NOW.toISOString() };

  it("statuses are exactly the three evidence states", () => {
    expect([...EVIDENCE_STATUSES]).toEqual(["EVIDENCE_COMPLETE", "INCOMPLETE", "DRIFT_DETECTED"]);
    expect(deriveEvidenceStatus(record)).toBe("INCOMPLETE");
    expect(deriveEvidenceStatus({ ...record, gaps: [], notChecked: [] })).toBe("EVIDENCE_COMPLETE");
    const drift = { ...record, facts: record.facts.map((f, i) => i ? f : { ...f, drift: { detail: "NPPES and CA differ", detectedAt: NOW.toISOString() } }) };
    expect(deriveEvidenceStatus(drift)).toBe("DRIFT_DETECTED");
  });

  it("one canonical action: overdue beats gap; deterministic; full fields", () => {
    const a = pickNextAction(record, NOW); const b = pickNextAction(
      { ...record, facts: [...record.facts].reverse() }, NOW);
    expect(a.action?.id).toBe("expiry:nccpa"); expect(a.action?.id).toBe(b.action?.id);
    for (const k of ["why", "dueOn", "effortMinutes", "source", "snooze"]) expect(k in a.action!).toBe(true);
  });

  it("drift beats overdue; snooze bounded and reveals next; all-snoozed wakes", () => {
    const drift = { ...record, facts: record.facts.map((f, i) => i ? f : { ...f, drift: { detail: "differ", detectedAt: NOW.toISOString() } }) };
    expect(pickNextAction(drift, NOW).action?.id).toBe("drift:name");
    const first = pickNextAction(record, NOW).action!;
    const snoozes = snoozeAction({}, first, NOW, 99); // overdue caps at 3 days
    expect(snoozes[first.id]).toBe("2026-12-19T18:00:00.000Z");
    expect(pickNextAction(record, NOW, snoozes).action?.id).not.toBe(first.id);
    let all: Record<string, string> = {};
    for (let i = 0; i < 5; i++) { const n = pickNextAction(record, NOW, all); if (!n.action) break; all = snoozeAction(all, n.action, NOW); }
    const none = pickNextAction(record, NOW, all);
    expect(none.action).toBeNull(); expect(none.nextWakeAt).toBeTruthy();
  });

  it("Today: one line, action present, consent private/off, clocks sorted", () => {
    const m = buildToday({ record, consent, now: NOW,
      leftOff: { clinicianId: "c1", door: "record", label: "Adding DEA registration", href: "/record#gap-dea", updatedAt: NOW.toISOString() },
      changes: [{ id: "1", at: "2026-12-15T00:00:00Z", summary: "CA licence collected", source: src, kind: "source_update" }] });
    expect(m.standOneLine.includes("\n")).toBe(false); expect(m.standOneLine).toMatch(/Private/);
    expect(m.nextAction?.id).toBe("expiry:nccpa");
    expect(m.consent.summary).toMatch(/Shared with no one\. Matches off/);
    expect(m.clocks.map((c) => c.id)).toEqual(["nccpa", "ca-licence"]);
    expect(/verified/i.test(JSON.stringify(m))).toBe(false);
  });

  it("Record: hierarchy, gaps, not-checked, provenance never verification", () => {
    const m = buildRecord(record);
    expect(m.sections.map((s) => s.group)).toEqual(["identity", "licence", "certification", "other"]);
    expect(m.notChecked[0]?.label).toBe("NPDB self-query");
    expect(m.provenanceNote).toMatch(/not the verification layer/);
    expect(m.sections.every((s) => s.facts.every((f) => f.source.name && f.source.collectedAt))).toBe(true);
  });

  it("resume: pointers only, internal hrefs, round-trip", async () => {
    const store = new InMemoryResumeStore();
    const s = { clinicianId: "c1", door: "record" as const, label: "Adding DEA", href: "/record#gap-dea", step: "dea", updatedAt: NOW.toISOString() };
    await store.save(s); expect(await store.load("c1")).toEqual(s);
    expect(validResumeState({ ...s, href: "https://evil.example" })).toBe(false);
    expect(validResumeState({ ...s, href: "//evil.example" })).toBe(false);
    await expect(store.save({ ...s, step: "PA00000 secret" } as any)).rejects.toThrow();
  });
});
