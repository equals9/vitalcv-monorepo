import { describe, expect, it } from "vitest";
import { buildCv, selectCvView } from "@/lib/cv-consent/cv/model";
import { grantConsent, requestConsent } from "@/lib/cv-consent/consent/ledger";
import { buildDeadlines, dispatchReminders, dueReminders, nextClocks } from "@/lib/cv-consent/deadlines/clocks";
import {
  advanceConnection, attachConsent, createManualConnection, dailyNodeBrief,
  deriveAdminQueue, feeOnStart, recordStart, recordTerms, submitConnection,
} from "@/lib/cv-consent/admin/operator";
import { buildDataExport, executeDeletion, type ClinicianDataRepository } from "@/lib/cv-consent/data/export-delete";
import { NOW, specimenInput } from "./cv-consent-fixtures";

const clocks = () => buildDeadlines({
  clinicianId: "specimen-1", recordLines: specimenInput.recordLines, today: NOW,
  rules: [{ id: "r1", name: "Specimen license renewal", owner: "Specimen Board",
    officialDestination: { name: "Specimen Board renewal", url: "https://example.invalid/renew" },
    nextSteps: ["Open the official renewal.", "Confirm address.", "Submit and keep the confirmation."],
    documentsToHaveReady: ["license number"], consequence: null,
    match: { lineIds: ["lic-1"] } }],
});

function connection(specimen = false) {
  return createManualConnection({
    id: "conn-1", clinicianId: "specimen-1", operatorId: "chris", now: NOW, specimen,
    need: { id: "need-1", organizationId: "org-1", organization: "Specimen Health",
      role: "PA, family medicine", needSource: "named human, by phone (specimen)" },
    rationale: "By hand: fit and timing, in the operator's words.",
    nextHumanAction: "Call the clinician.",
  });
}

describe("cv-consent deadlines, admin, and data", () => {
  it("clocks only where dates exist; exact steps from rules, honest absence without", () => {
    const { deadlines, unknownExpiry } = clocks();
    expect(unknownExpiry.map((u) => u.lineId)).toEqual(["oig-1"]); // no invented clock
    const lic = deadlines.find((d) => d.lineId === "lic-1");
    expect(lic?.owner).toBe("Specimen Board"); expect(lic?.daysUntil).toBe(30);
    expect(lic?.stepsEstablished).toBe(true); expect(lic?.nextSteps.length).toBe(3);
    const cert = deadlines.find((d) => d.lineId === "cert-1");
    expect(cert?.state).toBe("overdue"); expect(cert?.stepsEstablished).toBe(false);
    expect(cert?.nextSteps[0] ?? "").toMatch(/not established/);
    expect(nextClocks(deadlines).length).toBe(2);
  });

  it("reminders: most recent only, idempotent, and no fake sends ever", async () => {
    const { deadlines } = clocks();
    const due = dueReminders(deadlines, NOW, []);
    expect(due.filter((r) => r.deadlineId === "clock:lic-1").length).toBe(1); // not the 90/30 cascade
    expect(dueReminders(deadlines, NOW, due.map((r) => r.key)).length).toBe(0); // sent latest supersedes earlier
    const noProvider = await dispatchReminders({ reminders: due, deadlines, to: "s@example.invalid", optedIn: true });
    expect(noProvider.every((r) => r.status === "blocked_no_provider")).toBe(true);
    const noOptIn = await dispatchReminders({ reminders: due, deadlines, to: "s@example.invalid", optedIn: false,
      provider: { name: "fake", send: async () => ({ providerMessageId: "m1" }) } });
    expect(noOptIn.every((r) => r.status === "blocked_no_opt_in")).toBe(true);
    const empty = await dispatchReminders({ reminders: due.slice(0, 1), deadlines, to: "s@example.invalid", optedIn: true,
      provider: { name: "specimen", send: async () => ({ providerMessageId: "" }) } });
    expect(empty[0]?.status).toBe("failed");
    const sent = await dispatchReminders({ reminders: due.slice(0, 1), deadlines, to: "s@example.invalid", optedIn: true,
      provider: { name: "specimen", send: async (m) => { expect(m.idempotencyKey).toBeTruthy(); return { providerMessageId: "m-1" }; } } });
    expect(sent[0]?.status).toBe("sent");
  });

  it("admin queue: claimed vs stuck, owners named", () => {
    const q = deriveAdminQueue([
      { clinicianId: "a", displayName: "A Specimen", claimState: "claimed", claimedAt: NOW,
        lastActivityAt: NOW, evidence: { complete: 5, incomplete: 0, drifted: 0 },
        overdueDeadlines: 0, pendingConsentDecisions: 0 },
      { clinicianId: "b", displayName: "B Specimen", claimState: "claim_started",
        claimStartedAt: "2026-12-01T00:00:00Z", evidence: { complete: 0, incomplete: 2, drifted: 0 },
        overdueDeadlines: 0, pendingConsentDecisions: 0 },
    ], NOW);
    expect(q[0]?.state).toBe("stuck"); expect(q[0]?.nextAction?.owner).toBe("chris");
    expect(q[1]?.state).toBe("claimed"); expect(q[1]?.nextAction).toBe(null);
  });

  it("manual connection: no rationale no connection, consent gate, money only on start", () => {
    expect(() => createManualConnection({ ...connection(), rationale: " " } as never)).toThrow(/your words/);
    let c = connection();
    expect(feeOnStart(c)).toBe(null);
    c = advanceConnection(c, NOW, "consent_needed", "Asked.");
    expect(() => advanceConnection(c, NOW, "submitted", "skip")).toThrow(/its own gate/);

    const view = selectCvView(buildCv(specimenInput, { now: NOW }),
      { sections: ["education", "work", "licenses"], contactFields: [] });
    const consent = grantConsent(requestConsent({
      id: "consent-1", clinicianId: "specimen-1",
      recipient: { id: "org-1", organization: "Specimen Health", namedHumanOrRole: "Specimen recruiter", identityCheckedHow: "known to Chris (specimen)" },
      purpose: "one named role", cvVersion: view.version, cvContentHash: view.contentHash,
      fields: { sections: ["education", "work", "licenses"], contactFields: [] },
      expiresAt: "2027-02-01T00:00:00Z", now: NOW,
    }), { now: NOW, previewedContentHash: view.contentHash, explicitConfirmation: true });

    c = advanceConnection(attachConsent(c, consent, NOW), NOW, "consented", "Clinician said yes to this document.");
    expect(() => submitConnection(c, null, NOW, view.contentHash)).toThrow(/blocks the send/);
    expect(() => submitConnection(c, consent, NOW, "changed-cv")).toThrow(/ask again/);
    c = submitConnection(c, consent, NOW, view.contentHash);
    c = recordTerms(c, { feePercentOfBase: 10, guaranteeDays: 90, agreedAt: NOW, termsSource: "specimen signed terms" }, NOW);
    expect(feeOnStart(c)).toBe(null); // terms alone are not money
    c = advanceConnection(c, NOW, "in_conversation", "Talking.");
    c = advanceConnection(c, NOW, "offer", "Offer made.");
    expect(() => recordStart(c, NOW, { startDate: "2027-03-01", baseCompCents: 10_000_000, evidence: "", confirmedBy: "x" })).toThrow(/Hope is not a start/);
    c = recordStart(c, NOW, { startDate: "2027-03-01", baseCompCents: 10_000_000,
      evidence: "specimen start confirmation", confirmedBy: "Specimen Health" });
    const fee = feeOnStart(c);
    expect(fee?.clinicianFeeCents).toBe(0);
    expect(fee?.employerFeeCents).toBe(1_000_000);
    expect(fee?.guaranteeEndsOn).toBe("2027-05-30");
    const brief = dailyNodeBrief({ queue: [], connections: [c, connection(true)], today: NOW });
    expect(brief.realMoney.length).toBe(1); // specimen never enters the brief
  });

  it("export manifest+checksum; delete revokes first and reports retention plainly", async () => {
    const order: string[] = [];
    const repo: ClinicianDataRepository = {
      collect: async () => ({ consents: [{ id: 1 }], cvVersions: [{}, {}], identity: { id: "specimen-1" } }),
      revokeAllShares: async () => { order.push("revoke"); return { stopped: ["Specimen Health"], cannotRecall: ["One delivered copy."] }; },
      deleteClinicianData: async () => { order.push("delete");
        return { deleted: [{ section: "cvVersions", records: 2 }],
          retained: [{ section: "consentLedger", records: 1, reason: "specimen stated reason" }] }; },
    };
    const exp = await buildDataExport(repo, "specimen-1", NOW);
    expect(exp.manifest.map((m) => m.section)).toEqual(["consents", "cvVersions", "identity"]);
    expect(exp.checksum.length === 64).toBe(true);
    await expect(executeDeletion(repo, "specimen-1", { now: NOW, explicitConfirmation: false })).rejects.toThrow(/Nothing was deleted/);
    const report = await executeDeletion(repo, "specimen-1", { now: NOW, explicitConfirmation: true });
    expect(order).toEqual(["revoke", "delete"]);
    expect(report.plainWords).toMatch(/Retained: consentLedger \(1\) — specimen stated reason/);
    expect(report.plainWords).toMatch(/Cannot be recalled/);
  });
});
