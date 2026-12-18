// Synthetic only. Founder-concierge operator path: the founder reviews
// manual-review claims by hand (Dec 17 sprint ruling). No real clinician,
// licence, code, destination, or operator id appears here.
import { describe, expect, it } from "vitest";
import { ClaimService } from "@/lib/vitalcv-claim/claim";
import type { ClaimState } from "@/lib/vitalcv-claim/claim";
import {
  InMemoryConciergeClaimStore, OPERATOR_ENV_VAR, buildConciergeClaimService,
  operatorAllowlistFromEnv,
} from "@/lib/vitalcv-claim/concierge-server";

const NOW = new Date("2026-12-16T18:00:00Z");
const NPI = "1234567893";
const OPERATOR = "operator-1";
const licence = { licenceNumber: "PA-00000", issuingState: "CA", credential: "PA-C" };
const contact = { kind: "email" as const, destination: "synthetic@example.invalid" };

function fakes(over: Record<string, unknown> = {}) {
  const audit: any[] = []; const notified: any[] = []; let claim: any = null;
  const deps: any = {
    now: () => NOW,
    policy: { mode: "concierge", requireStepUp: true, maxCodeAttempts: 3, consentVersion: "synthetic-v1" },
    audit: { append: async (e: any) => { audit.push(e); } },
    notifier: { duplicateClaimAttempt: async (i: any) => { notified.push(i); } },
    licence: { match: async () => ({ result: "unavailable", reason: "source down" }) },
    codes: { issue: async () => ({ challengeId: "ch1", expiresAt: "2026-12-16T18:10:00Z" }),
             check: async (_id: string, c: string) => c === "000000" ? "correct" : "incorrect" },
    identityProof: { status: async () => "satisfied" },
    operators: { isOperator: async (u: string) => u === OPERATOR },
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
  return { deps, audit, notified, getClaim: () => claim };
}

async function toManualReview(svc: ClaimService): Promise<ClaimState> {
  const s = await svc.start(NPI, "user-1");
  return svc.submitLicence(s, licence, contact, true);
}

describe("vitalcv-claim founder-concierge operator path", () => {
  it("operator approve from manual_review reaches claimed, private/Matches off", async () => {
    const f = fakes(); const svc = new ClaimService(f.deps);
    const waiting = await toManualReview(svc);
    expect(waiting.status).toBe("manual_review");
    const done: any = await svc.operatorDecision(waiting, { operatorUserId: OPERATOR, approve: true });
    expect(done.status).toBe("claimed");
    expect(done.clinicianId).toBe("clin-1");
    expect([done.consent.privateByDefault, done.consent.matchesOn, done.consent.sharedWith]).toEqual([true, false, []]);
    expect(f.audit.map((e: any) => e.event)).toContain("operator_approved");
    expect(f.audit.map((e: any) => e.event)).toContain("claimed");
  });

  it("non-operator approve fails closed and state is unchanged", async () => {
    const f = fakes(); const svc = new ClaimService(f.deps);
    const waiting = await toManualReview(svc);
    const after = await svc.operatorDecision(waiting, { operatorUserId: "not-an-operator", approve: true });
    expect(after).toBe(waiting);
    expect(after.status).toBe("manual_review");
    expect(f.getClaim()).toBeNull();
    expect(f.audit.some((e: any) => e.event === "operator_denied")).toBe(true);
  });

  it("no operator port injected at all also fails closed", async () => {
    const f = fakes(); delete f.deps.operators;
    const svc = new ClaimService(f.deps);
    const waiting = await toManualReview(svc);
    const after = await svc.operatorDecision(waiting, { operatorUserId: OPERATOR, approve: true });
    expect(after.status).toBe("manual_review");
    expect(f.getClaim()).toBeNull();
  });

  it("operator reject path: rejected with reason, audited, nothing claimed", async () => {
    const f = fakes(); const svc = new ClaimService(f.deps);
    const waiting = await toManualReview(svc);
    const done = await svc.operatorDecision(waiting,
      { operatorUserId: OPERATOR, approve: false, reason: "Founder could not confirm this claim." });
    expect(done.status).toBe("rejected");
    expect(f.getClaim()).toBeNull();
    expect(f.audit.some((e: any) => e.event === "operator_rejected")).toBe(true);
  });

  it("duplicate claim is still blocked after an operator approval", async () => {
    const f = fakes(); const svc = new ClaimService(f.deps);
    const waiting = await toManualReview(svc);
    await svc.operatorDecision(waiting, { operatorUserId: OPERATOR, approve: true });
    const again: any = await svc.start(NPI, "someone-else");
    expect(again.status).toBe("blocked_duplicate");
    expect(f.notified.length).toBe(1);
    expect(f.audit.some((e: any) => e.event === "duplicate_blocked")).toBe(true);
  });

  it("audit for the whole concierge flow contains no licence, code, or destination strings", async () => {
    const f = fakes(); const svc = new ClaimService(f.deps);
    const waiting = await toManualReview(svc);
    await svc.operatorDecision(waiting, { operatorUserId: "intruder", approve: true });
    await svc.operatorDecision(waiting, { operatorUserId: OPERATOR, approve: true });
    const blob = JSON.stringify(f.audit);
    expect(blob.includes("PA00000")).toBe(false);
    expect(blob.includes("PA-00000")).toBe(false);
    expect(blob.includes("000000")).toBe(false);
    expect(blob.includes("example.invalid")).toBe(false);
  });

  it("operator allowlist reads only the named env var and fails closed when empty", async () => {
    const some = operatorAllowlistFromEnv({ [OPERATOR_ENV_VAR]: " op-a , op-b " });
    expect(await some.isOperator("op-a")).toBe(true);
    expect(await some.isOperator("op-b")).toBe(true);
    expect(await some.isOperator("op-c")).toBe(false);
    const none = operatorAllowlistFromEnv({});
    expect(await none.isOperator("op-a")).toBe(false);
  });

  it("wired builder: queue lists the waiting claim, operator decision drains it", async () => {
    const store = new InMemoryConciergeClaimStore();
    const audit: any[] = [];
    const wiring = buildConciergeClaimService({
      store,
      licence: { match: async () => ({ result: "unavailable", reason: "source down" }) },
      codes: { issue: async () => { throw new Error("not reached"); },
               check: async () => "incorrect" },
      identityProof: { status: async () => "satisfied" },
      notifier: { duplicateClaimAttempt: async () => {} },
      audit: { append: async (e: any) => { audit.push(e); } },
      consentVersion: "synthetic-v1",
      env: { [OPERATOR_ENV_VAR]: OPERATOR },
      now: () => NOW,
      newId: () => "attempt-1",
    });
    const { attemptId, state } = await wiring.sessions.start(NPI, "user-1");
    const waiting = await wiring.sessions.submitLicence(attemptId, "user-1", licence, contact, true);
    expect(waiting.state.status).toBe("manual_review");

    const queue = await store.listManualReview();
    expect(queue).toEqual([{ npi: NPI, userId: "user-1", reason: "source down" }]);
    expect(JSON.stringify(queue).includes("PA00000")).toBe(false);

    const denied = await wiring.sessions.operatorDecision(attemptId, "not-an-operator", { approve: true });
    expect(denied.state.status).toBe("manual_review");

    const decided = await wiring.sessions.operatorDecision(attemptId, OPERATOR, { approve: true });
    expect(decided.state.status).toBe("claimed");
    expect(await store.listManualReview()).toEqual([]);
    expect((await store.findByNpi(NPI))?.userId).toBe("user-1");
  });
});
