import type { ManualReviewEntry } from "../../lib/vitalcv-claim/concierge-server";

/** Founder-concierge review queue — UNMOUNTED. No app/ route renders this
 *  yet; it is the view half of the concierge wiring in
 *  lib/vitalcv-claim/concierge-server.ts.
 *
 *  Shows only what a reviewer needs to find the claim: the NPI, why it is
 *  waiting, and that it is waiting. Licence numbers, one-time codes, and
 *  contact destinations never appear here — the founder holds those out of
 *  band. Approve/Reject are injected callbacks; this component decides
 *  nothing and sends nothing. */
export function ConciergeQueue({ claims, onApprove, onReject }: {
  claims: ManualReviewEntry[];
  /** Server actions supplied by the integrator when this is mounted. */
  onApprove?: (npi: string) => void | Promise<void>;
  onReject?: (npi: string) => void | Promise<void>;
}) {
  return (
    <main className="vcv-concierge-queue">
      <h1>Claims waiting for your review</h1>
      <p>
        These claims could not be finished automatically, so they are
        waiting for a person — you — to decide. Approving a claim gives the
        clinician their record, private by default and shared with no one.
      </p>
      {claims.length ? (
        <ul>
          {claims.map((c) => (
            <li key={c.npi}>
              <p>NPI {c.npi}</p>
              <p>Why it is waiting: {c.reason}</p>
              <p>State: waiting for founder review</p>
              {onApprove ? (
                <button type="button" onClick={() => void onApprove(c.npi)}>
                  Approve this claim
                </button>
              ) : null}
              {onReject ? (
                <button type="button" onClick={() => void onReject(c.npi)}>
                  Reject this claim
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p>Nothing is waiting for review right now.</p>
      )}
    </main>
  );
}
