/**
 * Clocks in words (owner on every rule, exact steps or an honest "not
 * established"), and Chris's Node home: needs-a-human first, one connection
 * one object, money only on start. Server-component safe.
 */
import type { Deadline } from "@/lib/cv-consent/deadlines/clocks";
import type { AdminQueueItem, Connection } from "@/lib/cv-consent/admin/operator";
import { STAGE_OWNERS, connectionStuck, dailyNodeBrief, feeOnStart } from "@/lib/cv-consent/admin/operator";

export function DeadlineList({ deadlines, unknownExpiry }: {
  deadlines: Deadline[];
  unknownExpiry: { lineId: string; label: string; source: string }[];
}) {
  return (
    <main className="vcv-lane5">
      <p className="vcv-job">Your career deadlines, with the official source and exact next steps for each.</p>
      {deadlines.length === 0 && <p>No dated deadlines on your record. That is the whole truth, not a loading state.</p>}
      {deadlines.map((d) => (
        <article key={d.id}>
          <h3>{d.label} — {d.dueDate}</h3>
          <p className="vcv-meta">
            {d.state === "overdue" ? `${-d.daysUntil} days overdue` : `in ${d.daysUntil} days`} ·
            owner: {d.owner} · source: {d.source}
            {d.consequence ? ` · ${d.consequence}` : " · consequence not established in VitalCV"}
          </p>
          {!d.stepsEstablished && <p className="vcv-meta">Exact steps are not established in VitalCV yet — the official source below decides.</p>}
          <ol>{d.nextSteps.map((s, n) => <li key={n}>{s}</li>)}</ol>
          {d.documentsToHaveReady.length > 0 && (
            <p className="vcv-meta">Have ready: {d.documentsToHaveReady.join(", ")}.</p>
          )}
          {d.officialDestination && (
            <p>{d.officialDestination.url
              ? <a href={d.officialDestination.url}>{d.officialDestination.name} (official)</a>
              : `${d.officialDestination.name} (official)`}</p>
          )}
        </article>
      ))}
      {unknownExpiry.length > 0 && (
        <section aria-label="No expiry stated">
          <h2>No expiry stated by the source</h2>
          {unknownExpiry.map((u) => <p key={u.lineId} className="vcv-gap">{u.label} — {u.source} stated no expiry, so VitalCV invents no clock.</p>)}
        </section>
      )}
    </main>
  );
}

export function NodeAdminHome({ queue, connections, today }: {
  queue: AdminQueueItem[];
  connections: Connection[];
  today: string;
}) {
  const brief = dailyNodeBrief({ queue, connections, today });
  return (
    <main className="vcv-lane5">
      <p className="vcv-job">
        The Node: the human-run business behind VitalCV. Connections are made by hand;
        employers pay only when a clinician starts. Clinicians free, always.
      </p>
      <section aria-label="Needs a human">
        <h2>Needs a human</h2>
        {brief.needsAHuman.length === 0 && <p>Nothing needs you right now.</p>}
        <ul>{brief.needsAHuman.map((x, n) => <li key={n}>{x}</li>)}</ul>
        {brief.stalled.length > 0 && <><h3>Stalled</h3><ul>{brief.stalled.map((x, n) => <li key={n}>{x}</li>)}</ul></>}
        {brief.realMoney.length > 0
          ? <><h3>Real money</h3><ul>{brief.realMoney.map((x, n) => <li key={n}>{x}</li>)}</ul></>
          : <p className="vcv-meta">No starts yet, so no fees. No revenue theatre before a start.</p>}
      </section>
      <section aria-label="Connections">
        <h2>Connections, by hand</h2>
        {connections.map((c) => {
          const stuck = connectionStuck(c, today);
          const fee = feeOnStart(c);
          return (
            <article key={c.id}>
              <h3>{c.need.organization} — {c.need.role}{c.specimen ? " (specimen, never real work)" : ""}</h3>
              <p className="vcv-meta">
                {c.stage} for {stuck.stageAgeDays} days · owner: {STAGE_OWNERS[c.stage]} ·
                need source: {c.need.needSource} · consent: {c.consentId ?? "none — no send is possible"}
              </p>
              <p>Why, in Chris&apos;s words: {c.rationale}</p>
              {c.blocker && <p>Blocker: {c.blocker}</p>}
              {c.nextHumanAction && <p>Next human action: {c.nextHumanAction}</p>}
              {fee && <p>Started {fee.startDate}. Employer fee {fee.feePercentOfBase}% of base, guarantee to {fee.guaranteeEndsOn}. Clinician fee: none.</p>}
              <details><summary>History</summary>
                <ul>{c.history.map((h, n) => <li key={n}>{h.at.slice(0, 10)} — {h.detail}</li>)}</ul>
              </details>
            </article>
          );
        })}
      </section>
      <section aria-label="Clinicians">
        <h2>Claimed and stuck</h2>
        {queue.map((q) => (
          <article key={q.clinicianId}>
            <h3>{q.displayName} — {q.state.replace("_", " ")}{q.specimen ? " (specimen)" : ""}</h3>
            {q.stuckReasons.map((r, n) => <p key={n} className="vcv-gap">{r}</p>)}
            {q.nextAction && <p>Next: {q.nextAction.label} <span className="vcv-meta">(owner: {q.nextAction.owner})</span></p>}
          </article>
        ))}
      </section>
    </main>
  );
}
