"use client";
import { useState } from "react";
import type { CaLicenceDetails, ClaimState, ContactChannel } from "../../lib/vitalcv-claim/claim.ts";

/**
 * Claim UI. All effects are server actions supplied by the integrator,
 * each wrapping ClaimService server-side (session checked there, never
 * here). This component cannot send a code, match a licence, or mark
 * anything claimed on its own — it renders the state the server returns.
 * Critical words stay complete: identity, consent, private by default.
 */
/** Server actions wrapping ClaimSessions. The client sends only an opaque
 *  attempt id; authoritative state stays server-side (claim-server.ts). */
export type ClaimReply = { attemptId: string; state: ClaimState };
export interface ClaimActions {
  start(npi: string): Promise<ClaimReply>;
  submitLicence(attemptId: string, d: CaLicenceDetails, c: ContactChannel, consent: boolean): Promise<ClaimReply>;
  submitCode(attemptId: string, code: string): Promise<ClaimReply>;
  completeStepUp(attemptId: string): Promise<ClaimReply>;
}

export function ClaimFlow({ npi, displayName, actions, stepUpHref }: {
  npi: string; displayName: string; actions: ClaimActions;
  /** Real step-up provider entry point; absent = concierge/founder review copy. */
  stepUpHref?: string;
}) {
  const [s, setS] = useState<ClaimState>({ status: "preview", npi });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attemptId, setAttemptId] = useState("");
  const run = async (fn: () => Promise<ClaimReply>) => {
    setBusy(true); setError(null);
    try { const r = await fn(); setAttemptId(r.attemptId); setS(r.state); }
    catch { setError("Something failed on our side. Nothing was claimed. Try again."); }
    finally { setBusy(false); }
  };

  return (
    <section aria-labelledby="claim" className="vcv-claim">
      <h2 id="claim">Claim this record safely</h2>
      <p>An NPI alone never opens an account here. It identifies a public
        record; it does not prove the record is yours.</p>
      {error ? <p role="alert">{error}</p> : null}

      {s.status === "preview" && (
        <button disabled={busy} onClick={() => run(() => actions.start(npi))}>
          This is me — {displayName}
        </button>
      )}

      {s.status === "licence_pending" && (
        <form onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const kind = String(f.get("kind")) === "phone" ? "phone" : "email";
          void run(() => actions.submitLicence(attemptId,
            { licenceNumber: String(f.get("licence") ?? ""), issuingState: "CA", credential: "PA-C" },
            { kind, destination: String(f.get("destination") ?? "") },
            f.get("consent") === "on"));
        }}>
          <label>California PA licence number
            <input name="licence" required autoComplete="off" /></label>
          <label>Send a one-time code to
            <select name="kind"><option value="email">Email I control</option>
              <option value="phone">Phone I control</option></select></label>
          <label>Email or phone <input name="destination" required /></label>
          <label>
            <input type="checkbox" name="consent" required />{" "}
            I agree VitalCV may hold my collected professional record privately.
            Private by default, shared with no one, Matches off, until I choose
            otherwise. VitalCV collects evidence and shows provenance; employers
            still run their own primary-source checks.
          </label>
          <button disabled={busy} type="submit">Check licence and send code</button>
        </form>
      )}

      {s.status === "code_pending" && (
        <form onSubmit={(e) => {
          e.preventDefault();
          void run(() => actions.submitCode(attemptId, String(new FormData(e.currentTarget).get("code") ?? "")));
        }}>
          <p>A code was sent to the {s.contact.kind} you entered. It expires {s.expiresAt}.
            {" "}{s.attemptsLeft} attempt{s.attemptsLeft === 1 ? "" : "s"} left.</p>
          <label>One-time code <input name="code" required inputMode="numeric" autoComplete="one-time-code" /></label>
          <button disabled={busy} type="submit">Continue</button>
        </form>
      )}

      {s.status === "step_up_required" && (
        <div>
          <p>Licence and code matched. One more identity step protects your record
            from anyone who merely knows your NPI.</p>
          {stepUpHref ? <p><a href={stepUpHref}>Complete identity proof</a></p>
            : <p>We complete this step with you directly. Nothing is public meanwhile.</p>}
          <button disabled={busy} onClick={() => run(() => actions.completeStepUp(attemptId))}>
            I have completed it
          </button>
        </div>
      )}

      {s.status === "manual_review" && (
        <p>We could not check the California source right now ({s.reason}).
          Your claim is held for review — not approved, not rejected, nothing public.</p>
      )}
      {s.status === "blocked_duplicate" && (
        <p>This record is already claimed. The owner has been notified and this
          attempt logged. If this record is yours, <a href={s.disputeHref}>start a dispute</a>.</p>
      )}
      {s.status === "rejected" && <p role="alert">{s.reason}</p>}
      {s.status === "claimed" && (
        <p>Claimed. Private by default, shared with no one, Matches off.{" "}
          <a href="/today">Go to Today</a></p>
      )}
    </section>
  );
}
