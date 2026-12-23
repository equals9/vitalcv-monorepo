import Link from "next/link";
import { VITALCV_COPY } from "@/lib/vitalcv/copy";
import {
  STATUS_GLYPH,
  STATUS_PLAIN,
  buildClaimHref,
  factAttribution,
  formatCheckedDate,
  isStale,
  safeHttpsUrl,
  sortFacts,
  summarizeFacts,
  type EvidenceStatus,
  type PreviewCandidate,
  type PublicFact,
  type PublicPreviewRecord,
  type SourceAttempt,
} from "@/lib/vitalcv/preview";

/** Glyph + plain words + exact status. Never colour or motion alone. */
export function StatusWord({ status }: { status: EvidenceStatus }) {
  return (
    <span className="vcv-status">
      <span aria-hidden="true">{STATUS_GLYPH[status]} </span>
      {STATUS_PLAIN[status]}
      <code>{status}</code>
    </span>
  );
}

function SourceName({ name, url }: { name: string; url?: string }) {
  const safe = safeHttpsUrl(url);
  return safe ? (
    <a href={safe} rel="noopener noreferrer">
      {name}
    </a>
  ) : (
    <>{name}</>
  );
}

export function FactLine({ fact }: { fact: PublicFact }) {
  return (
    <li className="vcv-fact">
      <div className="vcv-fact-head">
        <span className="vcv-fact-label">{fact.label}</span>
        <StatusWord status={fact.status} />
      </div>
      {fact.value !== null ? (
        <p className="vcv-fact-value">{fact.value}</p>
      ) : (
        <p className="vcv-fact-gap">
          {fact.gapReason ?? "Not found in the sources read for this preview."}
        </p>
      )}
      <p className="vcv-attribution">
        <SourceName name={fact.source.name} url={fact.source.url} />
        {" · "}
        {fact.checkedAt
          ? `checked ${formatCheckedDate(fact.checkedAt)}`
          : "not checked yet"}
      </p>

      {fact.status === "DRIFT_DETECTED" && fact.conflicts?.length ? (
        <>
          <p className="vcv-attribution">These public values do not match:</p>
          <ul className="vcv-conflicts">
            {fact.conflicts.map((conflict, index) => (
              <li key={`${fact.id}-conflict-${index}`}>
                {conflict.value}
                <p className="vcv-attribution">
                  <SourceName
                    name={conflict.source.name}
                    url={conflict.source.url}
                  />
                  {" · "}
                  {conflict.checkedAt
                    ? `checked ${formatCheckedDate(conflict.checkedAt)}`
                    : "not checked yet"}
                </p>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {fact.doesNotEstablish ? (
        <details>
          <summary>What this source does and does not establish</summary>
          <p className="vcv-quiet">{fact.doesNotEstablish}</p>
          <p className="vcv-quiet">{factAttribution(fact)}</p>
        </details>
      ) : null}
    </li>
  );
}

const SOURCE_STATE_WORDS: Record<SourceAttempt["state"], string> = {
  returned: "returned",
  unavailable: "unavailable",
  not_checked: "not checked",
};

/** Only sources actually read or deliberately not checked. No fake live list. */
export function SourceList({ sources }: { sources: SourceAttempt[] }) {
  if (sources.length === 0) {
    return <p className="vcv-quiet">No sources were read for this preview.</p>;
  }
  return (
    <ul className="vcv-sources">
      {sources.map((source) => (
        <li key={source.sourceName}>
          {source.sourceName} — {SOURCE_STATE_WORDS[source.state]}
          {source.checkedAt
            ? ` · ${formatCheckedDate(source.checkedAt)}`
            : ""}
          {source.note ? <span className="vcv-quiet"> · {source.note}</span> : null}
        </li>
      ))}
    </ul>
  );
}

export function PublicPreview({
  record,
  claimBaseHref = null,
  now = new Date(),
}: {
  record: PublicPreviewRecord;
  /** Null until the claim lane names its route: honest ending, no dead button. */
  claimBaseHref?: string | null;
  now?: Date;
}) {
  const counts = summarizeFacts(record.facts);
  const stale = isStale(record.assembledAt, now);
  const identity = [record.credential, record.specialty, record.publicLocation]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <p className="vcv-boundary">{VITALCV_COPY.previewBoundary}</p>

      <h1 className="vcv-name">{record.displayName}</h1>
      {identity ? <p className="vcv-identity-line">{identity}</p> : null}
      <p className="vcv-npi-line">NPI {record.npi} (public)</p>

      <p className="vcv-summary">
        Is this you? {counts.EVIDENCE_COMPLETE} evidence complete ·{" "}
        {counts.INCOMPLETE} incomplete · {counts.DRIFT_DETECTED} where
        sources do not match. Assembled {formatCheckedDate(record.assembledAt)}.
      </p>
      {stale === true ? (
        <div className="vcv-error" role="status">
          <p>
            This preview is more than a day old, so public sources may have
            changed since. <Link href={`/preview?npi=${record.npi}`}>Read them again</Link>{" "}
            before relying on it.
          </p>
        </div>
      ) : null}
      {stale === null ? (
        <div className="vcv-error" role="status">
          <p>VitalCV cannot say when this preview was assembled, so treat its dates line by line.</p>
        </div>
      ) : null}

      <section className="vcv-section" aria-labelledby="vcv-facts">
        <h2 id="vcv-facts">What public systems show</h2>
        {record.facts.length === 0 ? (
          <p className="vcv-quiet">
            No public facts were returned for this NPI. That is a gap in what
            was read, not a statement about the clinician.
          </p>
        ) : (
          <ul className="vcv-facts">
            {sortFacts(record.facts).map((fact) => (
              <FactLine key={fact.id} fact={fact} />
            ))}
          </ul>
        )}
      </section>

      <section className="vcv-section" aria-labelledby="vcv-sources">
        <h2 id="vcv-sources">Sources</h2>
        <SourceList sources={record.sources} />
        <p className="vcv-quiet">
          If one source was unavailable, everything that returned is still
          above. One failure never erases the record.
        </p>
      </section>

      <section className="vcv-section" aria-labelledby="vcv-wrong">
        <h2 id="vcv-wrong">If something is wrong</h2>
        <p>
          <Link href="/preview">This isn&apos;t me</Link>
          <span className="vcv-quiet">
            {" "}— start again with a different NPI or name. Nothing was saved.
          </span>
        </p>
        <details className="vcv-fold" style={{ marginTop: "1rem" }}>
          <summary>This is out of date, or wrong at the source</summary>
          <p className="vcv-quiet">
            VitalCV shows what each public source said on the date beside the
            line; it cannot edit a registry or a board. Corrections belong to
            the source named on that line, and claiming your record lets you
            mark a line wrong, keep the public value visible, and be told
            when the source changes. No correction has been submitted from
            this preview.
          </p>
        </details>
      </section>

      <section className="vcv-section" aria-labelledby="vcv-next">
        <h2 id="vcv-next">Next</h2>
        <p className="vcv-job">
          Preview is public information only. Claiming adds the private
          record, deadline reminders, one reusable CV, and Matches only if
          you turn it on. {VITALCV_COPY.npiIsNotAPassword}
        </p>
        {claimBaseHref ? (
          <div className="vcv-actions">
            <Link className="vcv-button" href={buildClaimHref(claimBaseHref, record.npi)}>
              This is me — claim my record
            </Link>
            <Link href="/">{VITALCV_COPY.notNow}</Link>
          </div>
        ) : (
          <p className="vcv-quiet">
            Claiming is not open from this preview yet, so there is no button
            pretending otherwise. {VITALCV_COPY.notNow}
          </p>
        )}
      </section>
    </>
  );
}

/* ------------------------- Honest non-ok states ------------------------ */

export function PreviewUnavailable({
  reason,
  sources,
}: {
  reason: string;
  sources: SourceAttempt[];
}) {
  return (
    <div className="vcv-state">
      <h1 className="vcv-title">The preview can&apos;t be read right now</h1>
      <p>{reason}</p>
      <SourceList sources={sources} />
      <div className="vcv-actions">
        <Link className="vcv-button vcv-button-quiet" href="/preview">
          Start again
        </Link>
      </div>
    </div>
  );
}

export function PreviewNotFound({
  npi,
  sources,
}: {
  npi: string;
  sources: SourceAttempt[];
}) {
  return (
    <div className="vcv-state">
      <h1 className="vcv-title">No public listing found for that NPI</h1>
      <p>
        The sources below returned nothing for NPI {npi}. The digits pass the
        NPI check, so it may be a different NPI, a listing not yet public, or
        a source gap — VitalCV cannot tell which from here.
      </p>
      <SourceList sources={sources} />
      <div className="vcv-actions">
        <Link className="vcv-button vcv-button-quiet" href="/preview">
          Try a different NPI, or search by name
        </Link>
      </div>
    </div>
  );
}

export function PreviewError({ message }: { message: string }) {
  return (
    <div className="vcv-state">
      <h1 className="vcv-title">Something failed on VitalCV&apos;s side</h1>
      <p role="alert">{message}</p>
      <p className="vcv-quiet">Nothing was saved and no account was created.</p>
      <div className="vcv-actions">
        <Link className="vcv-button vcv-button-quiet" href="/preview">
          Start again
        </Link>
      </div>
    </div>
  );
}

export function PreviewLoading() {
  return (
    <div className="vcv-state" role="status" aria-live="polite">
      <h1 className="vcv-title">Reading public sources</h1>
      <p>
        VitalCV lists only the sources it actually read, so that list appears
        with the result — not before it.
      </p>
    </div>
  );
}

/** Name+state hits. The clinician chooses; nothing is auto-selected. */
export function CandidateList({
  candidates,
  sources,
}: {
  candidates: PreviewCandidate[];
  sources: SourceAttempt[];
}) {
  return (
    <>
      <h1 className="vcv-title">Which public listing is you?</h1>
      <p className="vcv-job">
        {candidates.length === 0
          ? "No public listings matched that name and state in the sources read."
          : "VitalCV will not pick a person for you. Choose your own listing."}
      </p>
      {candidates.length > 0 ? (
        <ul className="vcv-candidates">
          {candidates.map((candidate) => (
            <li key={candidate.npi}>
              <span className="vcv-candidate-name">{candidate.displayName}</span>
              <p className="vcv-identity-line">
                {[candidate.credential, candidate.specialty, candidate.publicLocation]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <p className="vcv-attribution">
                NPI {candidate.npi} · {candidate.source.name} ·{" "}
                {candidate.checkedAt
                  ? `checked ${formatCheckedDate(candidate.checkedAt)}`
                  : "not checked yet"}
              </p>
              <div className="vcv-actions" style={{ marginTop: "0.75rem" }}>
                <Link className="vcv-button vcv-button-quiet" href={`/preview?npi=${candidate.npi}`}>
                  This is me — see this record
                </Link>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <section className="vcv-section" aria-labelledby="vcv-search-sources">
        <h2 id="vcv-search-sources">Sources</h2>
        <SourceList sources={sources} />
      </section>
      <div className="vcv-actions">
        <Link href="/preview">None of these — search again</Link>
      </div>
    </>
  );
}
