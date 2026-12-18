"use client";
/**
 * Consent in complete words. No icon-only consent, no pre-ticked anything:
 * the confirm button exists only after the clinician has seen the exact
 * document (the parent renders CvDocumentView with the field-selected view
 * and passes its hash back). Sharing here never touches Matches/Board —
 * there is no such control on this sheet, and the sheet says so.
 */
import { useState } from "react";
import type { Consent, SharingState } from "@/lib/cv-consent/consent/ledger";
import { FEE_TRUTH, effectiveStatus, whoCanSeeMe } from "@/lib/cv-consent/consent/ledger";
import { CV_SECTION_LABELS, CV_SECTIONS } from "@/lib/cv-consent/cv/model";

export function ConsentSheet({ consent, onGrant, onDecline }: {
  consent: Consent;
  onGrant: (previewedContentHash: string) => void;
  onDecline: () => void;
}) {
  const [seen, setSeen] = useState(false);
  const notIncluded = CV_SECTIONS.filter((s) => !consent.fields.sections.includes(s));
  return (
    <section className="vcv-lane5" aria-label="Consent">
      <h2>Before anything moves</h2>
      <p>
        Share <strong>{consent.fields.sections.map((s) => CV_SECTION_LABELS[s]).join(", ")}</strong>
        {consent.fields.contactFields.length
          ? <> and your {consent.fields.contactFields.join(", ")}</>
          : <> and no contact details</>}
        {" "}with <strong>{consent.recipient.organization}</strong>
        {consent.recipient.namedHumanOrRole ? ` (${consent.recipient.namedHumanOrRole})` : " (no named human known)"}
        {" "}for {consent.purpose}, until {consent.expiresAt.slice(0, 10)}.
      </p>
      <p className="vcv-meta">
        CV version {consent.cvVersion}, content {consent.cvContentHash.slice(0, 12)} — exactly the
        document previewed here. Not included: {notIncluded.map((s) => CV_SECTION_LABELS[s]).join(", ") || "nothing"}.
        Recipient identity: {consent.recipient.identityCheckedHow ?? "not checked by VitalCV"}.
      </p>
      <p>{FEE_TRUTH}</p>
      <p className="vcv-meta">
        This shares one CV with one recipient. It does not turn Matches on, does not put you on
        any board, and does not publish anything. You can revoke at any time; revoking cannot
        recall a copy already delivered. Every view is logged.
      </p>
      <label>
        <input type="checkbox" checked={seen} onChange={(e) => setSeen(e.target.checked)} />
        {" "}I have seen the exact document above and I consent to this one share.
      </label>
      <div className="vcv-actions">
        <button type="button" disabled={!seen} onClick={() => onGrant(consent.cvContentHash)}>
          {seen ? "Consent and share" : "See the document first"}
        </button>
        <button type="button" onClick={onDecline}>Do not share</button>
      </div>
    </section>
  );
}

export function WhoCanSeeMe({ state, now, onRevoke, onEmergencyStop }: {
  state: SharingState;
  now: string;
  onRevoke: (consentId: string) => void;
  onEmergencyStop: () => void;
}) {
  const view = whoCanSeeMe(state, now);
  return (
    <main className="vcv-lane5">
      <p className="vcv-job">You decide who sees your record. Nothing is shared without your permission.</p>
      <p>{view.summary}</p>
      {view.active.length === 0 && <p className="vcv-meta">Nothing shared is a real state, not an empty page: no one can see your CV, and no view has been logged against an active share.</p>}
      {view.active.map(({ consent: c, lastView }) => (
        <article key={c.id}>
          <h3>{c.recipient.organization}{c.recipient.namedHumanOrRole ? ` — ${c.recipient.namedHumanOrRole}` : ""}</h3>
          <p className="vcv-meta">
            {c.fields.sections.map((s) => CV_SECTION_LABELS[s]).join(", ")} · {c.purpose} ·
            granted {c.grantedAt?.slice(0, 10)} · until {c.expiresAt.slice(0, 10)} · {effectiveStatus(c, now)} ·
            {lastView ? ` last viewed ${lastView.at.slice(0, 10)} by ${lastView.by}` : " never viewed"}
            {c.deliveredAt ? ` · copy delivered ${c.deliveredAt.slice(0, 10)} (revoking cannot recall it)` : ""}
          </p>
          <details>
            <summary>View log ({c.views.length}) and history</summary>
            <ul>{c.events.map((e, n) => <li key={n}>{e.at.slice(0, 10)} — {e.detail}</li>)}</ul>
          </details>
          <button type="button" onClick={() => onRevoke(c.id)}>Revoke</button>
        </article>
      ))}
      {view.pending.length > 0 && (
        <p className="vcv-meta">{view.pending.length} decision{view.pending.length === 1 ? "" : "s"} waiting on you. Nothing moves until you decide.</p>
      )}
      <hr />
      <button type="button" onClick={onEmergencyStop}>
        Emergency stop — Board and Matches off, public CV unpublished, every share revoked
      </button>
    </main>
  );
}
