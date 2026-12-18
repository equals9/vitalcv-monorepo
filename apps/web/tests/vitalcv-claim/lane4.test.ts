// Synthetic only. No real clinician, NPI owner, licence, email, or provider.
// 1234567893 is the textbook well-formed example NPI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaimService, transition } from "../../lib/vitalcv-claim/claim.ts";
import { ClaimSessions } from "../../lib/vitalcv-claim/claim-server.ts";
import { clerkAuthAdapter, requireClaimedRecord } from "../../lib/vitalcv-claim/auth.ts";
import { deriveEvidenceStatus, pickNextAction, snoozeAction } from "../../lib/vitalcv-claim/task-engine.ts";
import { buildRecord, buildToday } from "../../lib/vitalcv-claim/today.ts";
import { InMemoryResumeStore, validResumeState } from "../../lib/vitalcv-claim/resume.ts";
import { EVIDENCE_STATUSES, isWellFormedNpi } from "../../lib/vitalcv-claim/types.ts";
import type { ClinicianRecord } from "../../lib/vitalcv-claim/types.ts";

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

test("NPI well-formedness is identification only", () => {
  assert.equal(isWellFormedNpi(NPI), true);
  assert.equal(isWellFormedNpi("1234567890"), false);
  assert.equal(isWellFormedNpi("123"), false);
});

test("happy path: licence + controlled code + step-up, private/Matches off", async () => {
  const { deps, audit } = fakes(); const svc = new ClaimService(deps);
  const done: any = await svc.submitCode(await toCode(svc), "000000");
  assert.equal(done.status, "claimed");
  assert.deepEqual([done.consent.privateByDefault, done.consent.matchesOn, done.consent.sharedWith], [true, false, []]);
  assert.ok(audit.some((e) => e.event === "claimed"));
  assert.ok(!JSON.stringify(audit).includes("PA00000"), "licence never logged");
  assert.ok(!JSON.stringify(audit).includes("example.invalid"), "destination never logged");
});

test("NPI alone / no session / no consent / non-CA / mismatch all fail closed", async () => {
  const { deps } = fakes(); const svc = new ClaimService(deps);
  assert.equal((await svc.start(NPI, "")).status, "rejected");
  const s = await svc.start(NPI, "u");
  assert.equal((await svc.submitLicence(s, licence, contact, false)).status, "rejected");
  assert.equal((await svc.submitLicence(s, { ...licence, issuingState: "NV" }, contact, true)).status, "rejected");
  assert.equal((await svc.submitLicence(s, { ...licence, licenceNumber: "PA99999" }, contact, true)).status, "rejected");
});

test("duplicate blocks, notifies owner, logs, leaks no owner contact", async () => {
  const f = fakes(); f.setClaim({ clinicianId: "c0", userId: "owner", claimedAt: "2026-01-01T00:00:00Z" });
  const s: any = await new ClaimService(f.deps).start(NPI, "attacker");
  assert.equal(s.status, "blocked_duplicate"); assert.equal(s.disputeHref, "/claim/dispute");
  assert.equal(f.notified.length, 1);
  assert.deepEqual(f.audit.map((e) => e.event), ["duplicate_blocked", "duplicate_owner_notified"]);
  assert.ok(!JSON.stringify(s).includes("owner"));
});

test("duplicate notify failure still blocks and logs", async () => {
  const f = fakes({ notifier: { duplicateClaimAttempt: async () => { throw new Error("down"); } } });
  f.setClaim({ clinicianId: "c0", userId: "owner", claimedAt: "2026-01-01T00:00:00Z" });
  assert.equal((await new ClaimService(f.deps).start(NPI, "x")).status, "blocked_duplicate");
  assert.ok(f.audit.some((e) => e.event === "duplicate_notify_failed"));
});

test("race conflict at atomic create is blocked, never merged", async () => {
  const f = fakes(); const svc = new ClaimService(f.deps); const s = await toCode(svc);
  f.setClaim({ clinicianId: "winner", userId: "other", claimedAt: NOW.toISOString() });
  assert.equal((await svc.submitCode(s, "000000")).status, "blocked_duplicate");
});

test("code attempts lock; expired code rejected; unavailable source = manual review", async () => {
  const { deps } = fakes(); const svc = new ClaimService(deps); let s = await toCode(svc);
  s = await svc.submitCode(s, "111111"); s = await svc.submitCode(s, "111111");
  assert.equal((await svc.submitCode(s, "111111")).status, "rejected");
  const f2 = fakes({ licence: { match: async () => ({ result: "unavailable", reason: "source down" }) } });
  const svc2 = new ClaimService(f2.deps);
  assert.equal((await svc2.submitLicence(await svc2.start(NPI, "u"), licence, contact, true)).status, "manual_review");
});

test("step-up required holds claim; client assertion cannot complete it", async () => {
  let proof = "required";
  const f = fakes({ identityProof: { status: async () => proof } }); const svc = new ClaimService(f.deps);
  const s = await svc.submitCode(await toCode(svc), "000000");
  assert.equal(s.status, "step_up_required");
  assert.equal((await svc.completeStepUp(s)).status, "step_up_required");
  proof = "satisfied";
  assert.equal((await svc.completeStepUp(s)).status, "claimed");
});

test("self-serve without step-up is unconstructable; illegal transitions refused", () => {
  const { deps } = fakes(); deps.policy = { ...deps.policy, mode: "self_serve", requireStepUp: false };
  assert.throws(() => new ClaimService(deps), /IAL2/);
  const r = transition({ status: "preview", npi: NPI },
    { type: "CLAIMED", clinicianId: "x", consent: {} as any });
  assert.equal(r.ok, false); assert.equal(r.state.status, "preview");
});

test("claim sessions: another user cannot use an attempt id", async () => {
  const { deps } = fakes(); const rows = new Map();
  const sessions = new ClaimSessions(new ClaimService(deps),
    { load: async (id) => rows.get(id) ?? null, save: async (id, u, s) => { rows.set(id, { userId: u, state: s }); } },
    () => "attempt-1");
  const { attemptId } = await sessions.start(NPI, "user-1");
  const stolen = await sessions.submitLicence(attemptId, "attacker", licence, contact, true);
  assert.equal(stolen.state.status, "rejected");
});

test("auth adapter + private record binding", async () => {
  const f = fakes(); f.setClaim({ clinicianId: "c1", userId: "user-1", claimedAt: NOW.toISOString() });
  const ok = clerkAuthAdapter(async () => ({ userId: "user-1" }));
  assert.equal((await requireClaimedRecord(ok, f.deps.registry, NPI)).clinicianId, "c1");
  await assert.rejects(requireClaimedRecord(clerkAuthAdapter(async () => ({ userId: "other" })), f.deps.registry, NPI), /private/);
  await assert.rejects(requireClaimedRecord(clerkAuthAdapter(async () => ({ userId: null })), f.deps.registry, NPI), /Sign in/);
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

test("statuses are exactly the three evidence states", () => {
  assert.deepEqual([...EVIDENCE_STATUSES], ["EVIDENCE_COMPLETE", "INCOMPLETE", "DRIFT_DETECTED"]);
  assert.equal(deriveEvidenceStatus(record), "INCOMPLETE");
  assert.equal(deriveEvidenceStatus({ ...record, gaps: [], notChecked: [] }), "EVIDENCE_COMPLETE");
  const drift = { ...record, facts: record.facts.map((f, i) => i ? f : { ...f, drift: { detail: "NPPES and CA differ", detectedAt: NOW.toISOString() } }) };
  assert.equal(deriveEvidenceStatus(drift), "DRIFT_DETECTED");
});

test("one canonical action: overdue beats gap; deterministic; full fields", () => {
  const a = pickNextAction(record, NOW); const b = pickNextAction(
    { ...record, facts: [...record.facts].reverse() }, NOW);
  assert.equal(a.action?.id, "expiry:nccpa"); assert.equal(a.action?.id, b.action?.id);
  for (const k of ["why", "dueOn", "effortMinutes", "source", "snooze"]) assert.ok(k in a.action!);
});

test("drift beats overdue; snooze bounded and reveals next; all-snoozed wakes", () => {
  const drift = { ...record, facts: record.facts.map((f, i) => i ? f : { ...f, drift: { detail: "differ", detectedAt: NOW.toISOString() } }) };
  assert.equal(pickNextAction(drift, NOW).action?.id, "drift:name");
  const first = pickNextAction(record, NOW).action!;
  const snoozes = snoozeAction({}, first, NOW, 99); // overdue caps at 3 days
  assert.equal(snoozes[first.id], "2026-12-19T18:00:00.000Z");
  assert.notEqual(pickNextAction(record, NOW, snoozes).action?.id, first.id);
  let all = {};
  for (let i = 0; i < 5; i++) { const n = pickNextAction(record, NOW, all); if (!n.action) break; all = snoozeAction(all, n.action, NOW); }
  const none = pickNextAction(record, NOW, all);
  assert.equal(none.action, null); assert.ok(none.nextWakeAt);
});

test("Today: one line, action present, consent private/off, clocks sorted", () => {
  const m = buildToday({ record, consent, now: NOW,
    leftOff: { clinicianId: "c1", door: "record", label: "Adding DEA registration", href: "/record#gap-dea", updatedAt: NOW.toISOString() },
    changes: [{ id: "1", at: "2026-12-15T00:00:00Z", summary: "CA licence collected", source: src, kind: "source_update" }] });
  assert.ok(!m.standOneLine.includes("\n")); assert.match(m.standOneLine, /Private/);
  assert.equal(m.nextAction?.id, "expiry:nccpa");
  assert.match(m.consent.summary, /Shared with no one\. Matches off/);
  assert.deepEqual(m.clocks.map((c) => c.id), ["nccpa", "ca-licence"]);
  assert.ok(!/verified/i.test(JSON.stringify(m)));
});

test("Record: hierarchy, gaps, not-checked, provenance never verification", () => {
  const m = buildRecord(record);
  assert.deepEqual(m.sections.map((s) => s.group), ["identity", "licence", "certification", "other"]);
  assert.equal(m.notChecked[0]?.label, "NPDB self-query");
  assert.match(m.provenanceNote, /not the verification layer/);
  assert.ok(m.sections.every((s) => s.facts.every((f) => f.source.name && f.source.collectedAt)));
});

test("resume: pointers only, internal hrefs, round-trip", async () => {
  const store = new InMemoryResumeStore();
  const s = { clinicianId: "c1", door: "record" as const, label: "Adding DEA", href: "/record#gap-dea", step: "dea", updatedAt: NOW.toISOString() };
  await store.save(s); assert.deepEqual(await store.load("c1"), s);
  assert.equal(validResumeState({ ...s, href: "https://evil.example" }), false);
  assert.equal(validResumeState({ ...s, href: "//evil.example" }), false);
  await assert.rejects(store.save({ ...s, step: "PA00000 secret" } as any));
});
