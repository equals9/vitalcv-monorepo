/**
 * The document is the page. One-sentence job always visible; every line
 * proves itself (issuer / source / date / expiry) without a hover; facts
 * and the clinician's words are visibly different kinds of thing; gaps sit
 * where they belong. Server-component safe: no hooks, no handlers.
 * Styling: ./cv-consent.css (near-monochrome, navy only as interactive accent).
 */
import type { CvDocument } from "@/lib/cv-consent/cv/model";

export function CvDocumentView({ doc, audience = "clinician" }: {
  doc: CvDocument;
  audience?: "clinician" | "receiver";
}) {
  const orphanGaps = doc.gaps.filter((g) => !doc.sections.some((s) => s.id === g.section));
  return (
    <main className="vcv-lane5">
      <p className="vcv-job">Your CV, maintained from your record. Nothing is sent without you.</p>
      <header>
        <h1>{doc.identity.displayName}{doc.identity.credential ? `, ${doc.identity.credential}` : ""}</h1>
        <p className="vcv-meta">
          {[doc.identity.specialty, doc.identity.npi ? `NPI ${doc.identity.npi}` : null,
            ...Object.values(doc.contact)].filter(Boolean).join(" · ")}
        </p>
        <p className="vcv-meta">
          Version {doc.version} · generated {doc.generatedAt.slice(0, 10)} · content {doc.contentHash.slice(0, 12)}
        </p>
      </header>
      {doc.sections.map((s) => (
        <section key={s.id} aria-label={s.label}>
          <h2>{s.label}</h2>
          {s.lines.map((l) => (
            <article key={l.id} data-layer={l.layer} data-authorship={l.authorship}>
              <h3>{l.title}</h3>
              {l.startDate && (
                <p className="vcv-meta">{l.startDate.slice(0, 10)} – {l.endDate ? l.endDate.slice(0, 10) : "present, as entered"}</p>
              )}
              {l.detail && <p>{l.detail}</p>}
              <p className="vcv-provenance">
                {l.authorship === "clinician_entered"
                  ? "Your words — clinician-entered, not source-collected"
                  : `Source: ${l.provenance.source}`}
                {" · "}Issuer: {l.provenance.issuer ?? "not stated by the source"}
                {" · "}{l.authorship === "clinician_entered" ? "Entered" : "Collected"}: {l.provenance.date.slice(0, 10)}
                {" · "}{l.provenance.expiryStated ? `Expiry: ${l.provenance.expiryDate}` : "Expiry: none stated"}
                {l.evidenceStatus ? ` · ${l.evidenceStatus}` : ""}
                {l.expiryState === "expired_as_collected" ? " · expiry already past at generation" : ""}
              </p>
            </article>
          ))}
          {doc.gaps.filter((g) => g.section === s.id).map((g) => (
            <p key={g.id} className="vcv-gap">
              {g.label}
              {g.clinicianExplanation ? ` Clinician's words: ${g.clinicianExplanation}` : ""}
              {audience === "clinician" ? <span> {g.action}</span> : null}
            </p>
          ))}
        </section>
      ))}
      {orphanGaps.length > 0 && (
        <section aria-label="Not on this CV">
          <h2>Not on this CV</h2>
          {orphanGaps.map((g) => (
            <p key={g.id} className="vcv-gap">{g.label}{audience === "clinician" ? <span> {g.action}</span> : null}</p>
          ))}
        </section>
      )}
      <footer><p className="vcv-meta">{doc.provenanceStatement}</p></footer>
    </main>
  );
}
