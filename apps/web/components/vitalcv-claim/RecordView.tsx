import type { RecordModel } from "../../lib/vitalcv-claim/today.ts";
import { FourDoors } from "./FourDoors.tsx";

/** Record hierarchy: facts with source + dates, gaps in the open,
 *  not-checked named as not checked. No bare "Verified" anywhere. */
export function RecordView({ model, matchesOn }: { model: RecordModel; matchesOn: boolean }) {
  return (
    <main className="vcv-record">
      <FourDoors current="record" matchesOn={matchesOn} />
      <h1>{model.displayName}</h1>
      <p>NPI {model.npi} — an identifier, not proof of identity.</p>
      <p className="vcv-stand">{model.standOneLine}</p>
      <p><code>{model.status}</code></p>
      <p>{model.provenanceNote}</p>

      {model.sections.map((s) => (
        <section key={s.group} aria-labelledby={`sec-${s.group}`}>
          <h2 id={`sec-${s.group}`}>{s.label}</h2>
          <dl>
            {s.facts.map((f) => (
              <div key={f.id} id={f.id}>
                <dt>{f.label}</dt>
                <dd>
                  {f.value}
                  {f.expiresOn ? <> · expires {f.expiresOn}</> : null}
                  <br />
                  <small>
                    Source: {f.source.url ? <a href={f.source.url}>{f.source.name}</a> : f.source.name}
                    {f.source.sourceUpdatedAt ? `, updated ${f.source.sourceUpdatedAt}` : ""}
                    {`, collected ${f.source.collectedAt.slice(0, 10)}`}
                  </small>
                  {f.drift ? <><br /><strong>Drift detected:</strong> {f.drift.detail}</> : null}
                </dd>
              </div>
            ))}
          </dl>
          {s.gaps.map((g) => (
            <p key={g.id} id={`gap-${g.id}`}>
              <strong>Missing: {g.label}.</strong> {g.whyItMatters}
              {g.onlyClinicianCanClose ? " Only you can close this gap." : ""}
              {` About ${g.effortMinutes} minute${g.effortMinutes === 1 ? "" : "s"}.`}
            </p>
          ))}
        </section>
      ))}

      <section aria-labelledby="not-checked">
        <h2 id="not-checked">Not checked yet</h2>
        {model.notChecked.length ? (
          <ul>{model.notChecked.map((n) => <li key={n.id}>{n.label} — {n.reason}</li>)}</ul>
        ) : <p>Every source in this California PA-C scope has been collected.</p>}
      </section>
    </main>
  );
}
