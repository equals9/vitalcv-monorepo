import { describe, expect, it } from "vitest";
import { buildCv, diffCv, selectCvView } from "@/lib/cv-consent/cv/model";
import { PdfNotConfiguredError, renderCvHtml, renderCvJson, renderCvPdf } from "@/lib/cv-consent/cv/render";
import { NOW, specimenInput } from "./cv-consent-fixtures";

describe("cv-consent CV model", () => {
  it("two layers + clinician words, provenance on every line, private by default", () => {
    const doc = buildCv(specimenInput, { now: NOW });
    const lines = doc.sections.flatMap((s) => s.lines);
    expect(lines.some((l) => l.layer === "volatile_present")).toBe(true);
    expect(lines.some((l) => l.layer === "immutable_past")).toBe(true);
    expect(lines.some((l) => l.layer === "clinician_words" && l.evidenceStatus === null)).toBe(true);
    for (const l of lines) {
      expect("issuer" in l.provenance && l.provenance.source && l.provenance.date).toBeTruthy();
      expect(l.provenance.expiryStated).toBe(l.provenance.expiryDate !== null);
    }
    expect(doc.contact).toEqual({}); // no contact field without naming it
    expect(doc.provenanceStatement).toMatch(/not a verification layer/);
  });

  it("gaps named: drift, expired, incomplete, timeline with the clinician's words, never scored", () => {
    const doc = buildCv(specimenInput, { now: NOW });
    const kinds = doc.gaps.map((g) => g.kind);
    for (const k of ["drifted_line", "expired_line", "incomplete_line", "timeline"]) expect(kinds.includes(k as never), k).toBe(true);
    const timeline = doc.gaps.find((g) => g.kind === "timeline");
    expect(timeline?.clinicianExplanation).toBe("Family time, by choice.");
    expect(timeline?.action ?? "").toMatch(/never scored/i);
    const bare = buildCv({ ...specimenInput, clinicianEntries: [], recordLines: [] }, { now: NOW });
    expect(bare.gaps.map((g) => g.section)).toEqual(["education", "work", "licenses"]);
  });

  it("dated/versioned: identical rebuild mints nothing, a change mints v2 with a diff", () => {
    const v1 = buildCv(specimenInput, { now: NOW });
    expect(buildCv(specimenInput, { now: "2026-12-17T09:00:00Z", previous: v1 })).toBe(v1);
    const changed = { ...specimenInput, clinicianEntries: [...specimenInput.clinicianEntries,
      { id: "pub-1", kind: "publication" as const, title: "Specimen paper", enteredAt: NOW }] };
    const v2 = buildCv(changed, { now: "2026-12-17T09:00:00Z", previous: v1 });
    expect(v2.version).toBe(2); expect(v2.supersedesVersion).toBe(1);
    expect(diffCv(v1, v2).added).toEqual(["pub-1"]);
  });

  it("field-selected view is exact: only named sections/contact, new pinned hash", () => {
    const full = buildCv(specimenInput, { now: NOW, includeContactFields: ["email", "phone"] });
    const view = selectCvView(full, { sections: ["education", "work"], contactFields: ["email"] });
    expect(view.sections.map((s) => s.id)).toEqual(["education", "work"]);
    expect(Object.keys(view.contact)).toEqual(["email"]);
    expect(view.contentHash).not.toBe(full.contentHash);
    expect(view.derivedFromContentHash).toBe(full.contentHash);
    expect(renderCvHtml(view, { audience: "receiver" }).includes("Specimen PA license")).toBe(false);
  });

  it("HTML escapes, prints, says provenance; JSON round-trips; PDF never fakes", async () => {
    const doc = buildCv({ ...specimenInput, identity: { ...specimenInput.identity, displayName: "<script>x</script>" } }, { now: NOW });
    const html = renderCvHtml(doc, { audience: "clinician" });
    expect(html.includes("<script>x")).toBe(false); expect(html).toMatch(/@media print/);
    expect(html).toMatch(/Expiry: none stated/); expect(html).toMatch(/DRIFT_DETECTED/);
    expect(/\bVerified\b/.test(html)).toBe(false);
    expect(JSON.parse(renderCvJson(doc)).contentHash).toBe(doc.contentHash);
    await expect(renderCvPdf(doc, { audience: "clinician" })).rejects.toThrow(PdfNotConfiguredError);
    const pdf = await renderCvPdf(doc, { audience: "clinician" },
      { render: async (h) => ({ bytes: new TextEncoder().encode(h.slice(0, 10)), pageCount: null }) });
    expect(pdf.contentHash).toBe(doc.contentHash); expect(pdf.pageCount).toBe(null);
  });
});
