import Link from "next/link";
import type { TodayModel } from "../../lib/vitalcv-claim/today.ts";
import { FourDoors } from "./FourDoors.tsx";

/** Today: stand (one line) -> one next action -> left off -> changes ->
 *  consent -> clocks. The action is above changes by construction. */
export function TodayView({ model, onSnooze }: {
  model: TodayModel;
  /** Server action; persists via SnoozeStore. Omit to hide the control. */
  onSnooze?: (formData: FormData) => Promise<void>;
}) {
  const a = model.nextAction;
  return (
    <main className="vcv-today">
      <FourDoors current="today" matchesOn={model.consent.matchesOn} />
      <h1>Today</h1>
      <p className="vcv-stand">{model.standOneLine}</p>
      <p className="vcv-status"><code>{model.status}</code></p>

      <section aria-labelledby="next-action">
        <h2 id="next-action">One thing to do next</h2>
        {a ? (
          <div>
            <p><Link href={a.href}>{a.title}</Link></p>
            <p>{a.why}</p>
            <dl>
              <dt>Due</dt><dd>{a.dueOn ?? "No fixed date"}</dd>
              <dt>Takes</dt><dd>About {a.effortMinutes} minute{a.effortMinutes === 1 ? "" : "s"}</dd>
              <dt>Source</dt>
              <dd>{a.source.name}, collected {a.source.collectedAt.slice(0, 10)}</dd>
            </dl>
            {onSnooze && a.snooze.canSnooze ? (
              <form action={onSnooze}>
                <input type="hidden" name="actionId" value={a.id} />
                <button type="submit">Remind me later</button>
              </form>
            ) : null}
            {model.remaining > 0 ? <p>{model.remaining} more after this. One at a time.</p> : null}
          </div>
        ) : model.nextWakeAt ? (
          <p>Nothing needs you right now. The next reminder returns {model.nextWakeAt.slice(0, 10)}.</p>
        ) : (
          <p>Nothing needs you right now.</p>
        )}
      </section>

      {model.leftOff ? (
        <section aria-labelledby="left-off">
          <h2 id="left-off">Where you left off</h2>
          <p><Link href={model.leftOff.href}>{model.leftOff.label}</Link></p>
        </section>
      ) : null}

      <section aria-labelledby="changes">
        <h2 id="changes">What changed</h2>
        {model.changes.length ? (
          <ul>{model.changes.map((c) => (
            <li key={c.id}>{c.at.slice(0, 10)} — {c.summary} <span>({c.source.name})</span></li>
          ))}</ul>
        ) : <p>No changes collected yet.</p>}
      </section>

      <section aria-labelledby="consent">
        <h2 id="consent">Who can see this</h2>
        <p>{model.consent.summary}</p>
      </section>

      <section aria-labelledby="clocks">
        <h2 id="clocks">Clocks</h2>
        {model.clocks.length ? (
          <ul>{model.clocks.map((c) => (
            <li key={c.id}>{c.label}: expires {c.expiresOn} ({c.daysRemaining} days, per {c.source.name})</li>
          ))}</ul>
        ) : <p>No expiry dates collected yet. That is an unknown, not an all-clear.</p>}
      </section>
    </main>
  );
}
