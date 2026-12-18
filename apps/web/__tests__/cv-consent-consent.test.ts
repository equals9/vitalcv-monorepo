import { describe, expect, it } from "vitest";
import { buildCv, selectCvView } from "@/lib/cv-consent/cv/model";
import {
  PRIVATE_BY_DEFAULT, assertConsentCovers, effectiveStatus, emergencyStop,
  expireIfDue, grantConsent, grantInState, narrowConsent, recordDelivery,
  recordView, requestConsent, revokeConsent, whoCanSeeMe,
} from "@/lib/cv-consent/consent/ledger";
import { issueShareToken, revokeShareToken, verifyShareToken } from "@/lib/cv-consent/consent/share-tokens";
import { NOW, specimenInput } from "./cv-consent-fixtures";

function pending() {
  const full = buildCv(specimenInput, { now: NOW, includeContactFields: ["email"] });
  const view = selectCvView(full, { sections: ["education", "work", "licenses"], contactFields: [] });
  const c = requestConsent({
    id: "consent-1", clinicianId: "specimen-1",
    recipient: { id: "org-1", organization: "Specimen Health", namedHumanOrRole: null, identityCheckedHow: null },
    purpose: "one named role", cvVersion: view.version, cvContentHash: view.contentHash,
    fields: { sections: ["education", "work", "licenses"], contactFields: [] },
    expiresAt: "2027-01-16T00:00:00Z", now: NOW,
  });
  return { view, c };
}
const granted = () => { const { view, c } = pending();
  return { view, c: grantConsent(c, { now: NOW, previewedContentHash: view.contentHash, explicitConfirmation: true }) }; };

describe("cv-consent consent ledger", () => {
  it("consent is to a seen object: mismatch and pre-ticked both refuse", () => {
    const { view, c } = pending();
    expect(() => grantConsent(c, { now: NOW, previewedContentHash: "other", explicitConfirmation: true })).toThrow(/not the document/);
    expect(() => grantConsent(c, { now: NOW, previewedContentHash: view.contentHash, explicitConfirmation: false })).toThrow(/pre-ticked/);
    expect(() => requestConsent({ ...c, id: "x", now: NOW, fields: { sections: [], contactFields: [] } } as never)).toThrow(/at least one/);
  });

  it("sharing a CV NEVER turns Matches/Board/public on — same object back", () => {
    const { view, c } = pending();
    const state = { visibility: { ...PRIVATE_BY_DEFAULT }, consents: [c] };
    const after = grantInState(state, c.id, { now: NOW, previewedContentHash: view.contentHash, explicitConfirmation: true });
    expect(after.visibility).toBe(state.visibility);
    expect(after.visibility).toEqual({ matchesOn: false, boardOn: false, publicCvOn: false });
    expect(whoCanSeeMe(after, NOW).summary).toMatch(/Matches off, Board off/);
    expect(whoCanSeeMe({ visibility: PRIVATE_BY_DEFAULT, consents: [] }, NOW).summary).toMatch(/^Private\./);
  });

  it("narrow is an edit; broadening is a new decision; changed CV is not covered", () => {
    const { view, c } = granted();
    const narrower = narrowConsent(c, NOW, { fields: { sections: ["work"], contactFields: [] } });
    expect(narrower.fields.sections).toEqual(["work"]);
    expect(() => narrowConsent(c, NOW, { fields: { sections: ["work", "sanctions"], contactFields: [] } })).toThrow(/new decision/);
    expect(() => narrowConsent(c, NOW, { expiresAt: "2027-06-01T00:00:00Z" })).toThrow(/new decision/);
    expect(() => assertConsentCovers(c, NOW, { recipientId: "org-1", cvContentHash: "changed" })).toThrow(/ask again/);
    expect(() => assertConsentCovers(c, NOW, { recipientId: "org-2", cvContentHash: view.contentHash })).toThrow(/different recipient/);
  });

  it("expiry stops access by computation, views log, revoke names what it cannot claw back", () => {
    const { view, c } = granted();
    let live = recordDelivery(c, NOW, view.contentHash);
    live = recordView(live, { at: NOW, by: "Specimen Health", via: "share_link" });
    expect(live.views.length).toBe(1);
    expect(effectiveStatus(live, "2027-01-16T00:00:00Z")).toBe("expired");
    const logged = expireIfDue(live, "2027-01-20T00:00:00Z");
    expect(expireIfDue(logged, "2027-01-21T00:00:00Z").events.filter((e) => e.kind === "expired").length).toBe(1);
    expect(recordView(live, { at: "2027-02-01T00:00:00Z", by: "x", via: "share_link" }).views.length).toBe(1);
    const { consent, cannotClawBack } = revokeConsent(live, NOW);
    expect(consent.status).toBe("revoked"); expect(cannotClawBack ?? "").toMatch(/cannot recall/);
  });

  it("share tokens: hashed at rest, bound, clamped, killed by consent revoke", () => {
    const { c } = granted();
    const { token, record } = issueShareToken(c, { id: "t1", now: NOW, expiresAt: "2028-01-01T00:00:00Z" });
    expect(JSON.stringify(record).includes(token)).toBe(false);
    expect(record.expiresAt).toBe(c.expiresAt);
    expect(verifyShareToken(token, record, c, NOW)).toEqual({ ok: true });
    expect(verifyShareToken("vcvs_wrong", record, c, NOW).ok).toBe(false);
    expect(verifyShareToken(token, revokeShareToken(record, NOW), c, NOW)).toEqual({ ok: false, reason: "token_revoked" });
    expect(verifyShareToken(token, record, revokeConsent(c, NOW).consent, NOW)).toEqual(
      { ok: false, reason: "consent_not_active" });
    expect(() => issueShareToken(revokeConsent(c, NOW).consent, { id: "t2", now: NOW })).toThrow(/no link/);
  });

  it("emergency stop: everything off, losses named", () => {
    const { view, c } = granted();
    const state = { visibility: { matchesOn: true, boardOn: true, publicCvOn: true },
      consents: [recordDelivery(c, NOW, view.contentHash)] };
    const out = emergencyStop(state, NOW);
    expect(out.state.visibility).toEqual(PRIVATE_BY_DEFAULT);
    expect(out.stopped.includes("Matches") && out.stopped.includes("Board")).toBe(true);
    expect(out.cannotRecall.length).toBe(1);
  });
});
