/**
 * One rendering, three exits: screen/print HTML, structured JSON, and a PDF
 * interface. There is no bundled PDF dependency and no fake PDF — without a
 * configured renderer, renderCvPdf throws a named error the UI can say out loud.
 * What was seen is what leaves: every format is generated from the same
 * CvDocument (same contentHash) the clinician previewed.
 */
import type { CvDocument, CvLine } from "./model";
import { datePart } from "../shared/dates";

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}

function provenanceLine(l: CvLine): string {
  const p = l.provenance;
  const parts = [
    l.authorship === "clinician_entered" ? "Clinician-entered — the clinician's own words" : `Source: ${p.source}`,
    `Issuer: ${p.issuer ?? "not stated by the source"}`,
    `${l.authorship === "clinician_entered" ? "Entered" : "Collected"}: ${datePart(p.date)}`,
    p.expiryStated ? `Expiry: ${p.expiryDate}` : "Expiry: none stated",
  ];
  if (l.evidenceStatus) parts.push(l.evidenceStatus);
  if (l.expiryState === "expired_as_collected") parts.push("expiry already past at generation");
  return parts.join(" · ");
}

export interface RenderOptions {
  /** Clinician sees gap actions in place; a receiver sees gaps named, without homework. */
  audience: "clinician" | "receiver";
}

export function renderCvHtml(doc: CvDocument, opts: RenderOptions): string {
  const e = escapeHtml;
  const contact = Object.values(doc.contact).filter(Boolean).join(" · ");
  const sections = doc.sections.map((s) => `
    <section aria-label="${e(s.label)}">
      <h2>${e(s.label)}</h2>
      ${s.lines.map((l) => `
      <article class="line" data-layer="${l.layer}" data-authorship="${l.authorship}">
        <h3>${e(l.title)}</h3>
        ${l.startDate ? `<p class="dates">${e(datePart(l.startDate))} – ${l.endDate ? e(datePart(l.endDate)) : "present, as entered"}</p>` : ""}
        ${l.detail ? `<p>${e(l.detail)}</p>` : ""}
        <p class="provenance">${e(provenanceLine(l))}</p>
      </article>`).join("")}
      ${doc.gaps.filter((g) => g.section === s.id).map((g) => `
      <p class="gap">${e(g.label)}${g.clinicianExplanation ? ` Clinician's words: ${e(g.clinicianExplanation)}` : ""}${opts.audience === "clinician" ? ` <span class="action">${e(g.action)}</span>` : ""}</p>`).join("")}
    </section>`).join("");
  const orphanGaps = doc.gaps.filter((g) => !doc.sections.some((s) => s.id === g.section));
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>${e(doc.identity.displayName)} — CV v${doc.version}</title>
<style>
  body{font:16px/1.55 -apple-system,"Segoe UI",sans-serif;color:#111;max-width:46rem;margin:3rem auto;padding:0 1.5rem}
  h1{font-size:2rem;margin:0} h2{font-size:.85rem;letter-spacing:.12em;text-transform:uppercase;
  border-bottom:1px solid #ddd;padding-bottom:.35rem;margin:2.2rem 0 .8rem}
  h3{font-size:1rem;margin:1.1rem 0 .1rem} p{margin:.15rem 0}
  .meta,.provenance,.dates{color:#555;font-size:.85rem}
  .gap{color:#555;border-left:2px solid #ccc;padding-left:.7rem;margin:.8rem 0}
  footer{margin-top:3rem;border-top:1px solid #ddd;padding-top:1rem;color:#555;font-size:.85rem}
  a{color:#1b2a4a}
  @media print{body{margin:0;max-width:none} .action{display:none}
    section,article{break-inside:avoid} @page{margin:2cm}}
</style></head><body>
<header>
  <h1>${e(doc.identity.displayName)}${doc.identity.credential ? `, ${e(doc.identity.credential)}` : ""}</h1>
  <p class="meta">${[doc.identity.specialty, doc.identity.npi ? `NPI ${doc.identity.npi}` : null, contact || null]
    .filter(Boolean).map((x) => e(x as string)).join(" · ")}</p>
  <p class="meta">CV version ${doc.version} · generated ${e(datePart(doc.generatedAt))} · content ${e(doc.contentHash.slice(0, 12))}</p>
</header>
${sections}
${orphanGaps.length ? `<section aria-label="Not on this CV"><h2>Not on this CV</h2>
  ${orphanGaps.map((g) => `<p class="gap">${e(g.label)}${opts.audience === "clinician" ? ` <span class="action">${e(g.action)}</span>` : ""}</p>`).join("")}
</section>` : ""}
<footer><p>${e(doc.provenanceStatement)}</p></footer>
</body></html>\n`;
}

export function renderCvJson(doc: CvDocument): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}

export interface PdfRenderer {
  /** Must render the exact HTML given; pageCount only if actually known. */
  render(html: string): Promise<{ bytes: Uint8Array; pageCount: number | null }>;
}

export class PdfNotConfiguredError extends Error {
  code = "PDF_NOT_CONFIGURED";
  constructor() {
    super("PDF export is not configured yet. Print or save the HTML CV, or download the JSON — nothing was generated.");
  }
}

export async function renderCvPdf(
  doc: CvDocument, opts: RenderOptions, renderer?: PdfRenderer | null,
): Promise<{ bytes: Uint8Array; pageCount: number | null; contentHash: string }> {
  if (!renderer) throw new PdfNotConfiguredError();
  const out = await renderer.render(renderCvHtml(doc, opts));
  if (!out.bytes || out.bytes.length === 0) throw new Error("PDF renderer returned no bytes; refusing to hand over an empty file.");
  return { ...out, contentHash: doc.contentHash };
}
