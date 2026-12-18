/**
 * Founder-concierge server wiring — built, NOT mounted.
 *
 * Chris's Dec 17 sprint ruling: the claim path is founder-concierge. Chris
 * reviews manual-review claims by hand and approves or rejects them. There
 * is NO new identity vendor and NO self-serve identity partner in this
 * path, so this module wires only what already exists: the repo's real
 * Clerk server auth, an operator allowlist, and the claim ports.
 *
 * Nothing here is imported by any app/ route. Mounting is a separate,
 * later step, and persistence is the fresh private store described by
 * ConciergeClaimStore below — explicitly NOT this public repo's database
 * and NOT the unapplied SQL draft in db/. The in-memory implementation is
 * for tests and local review only; it loses state on restart.
 */
import { clerkAuthAdapter } from "./auth";
import type { AuthProvider } from "./auth";
import { ClaimService } from "./claim";
import type {
  AuditLog, ClaimRegistry, ClaimState, ExistingClaim,
  IdentityProofProvider, LicenceMatcher, OneTimeCodeProvider, OperatorChecker,
  OwnerNotifier,
} from "./claim";
import type { ClaimAttemptStore } from "./claim-server";
import { ClaimSessions } from "./claim-server";
import type { IsoDateTime } from "./types";

/* ------------------------- operator allowlist -------------------------- */

/** Env var NAME only. The value (a comma-separated list of operator user
 *  ids) is set in the deployment environment and never committed. */
export const OPERATOR_ENV_VAR = "VITALCV_CLAIM_OPERATORS";

/** Fails closed: unset/empty env means nobody is an operator. */
export function operatorAllowlistFromEnv(
  env: Record<string, string | undefined>,
): OperatorChecker {
  const ids = new Set(
    (env[OPERATOR_ENV_VAR] ?? "").split(",").map((x) => x.trim()).filter(Boolean),
  );
  return { isOperator: (userId: string) => ids.has(userId) };
}

/* --------------------- future private store port ----------------------- */

/** One claim waiting for the founder's hand review. Carries no licence
 *  numbers, codes, or contact destinations — the founder holds those out
 *  of band. */
export interface ManualReviewEntry {
  npi: string;
  userId: string;
  reason: string;
}

/** The store the concierge path will persist to: a FRESH PRIVATE store,
 *  created when this path is mounted for real. This interface is the whole
 *  commitment for now — claim registry, server-side attempt state, and the
 *  manual-review queue derived from that state. */
export interface ConciergeClaimStore extends ClaimRegistry, ClaimAttemptStore {
  listManualReview(): Promise<ManualReviewEntry[]>;
}

/** In-memory ConciergeClaimStore for tests and local review ONLY. */
export class InMemoryConciergeClaimStore implements ConciergeClaimStore {
  private attempts = new Map<string, { userId: string; state: ClaimState }>();
  private claims = new Map<string, ExistingClaim & { npi: string }>();
  private seq = 0;

  async load(attemptId: string) { return this.attempts.get(attemptId) ?? null; }
  async save(attemptId: string, userId: string, state: ClaimState) {
    this.attempts.set(attemptId, { userId, state });
  }

  async findByNpi(npi: string) { return this.claims.get(npi) ?? null; }
  async findByUserId(userId: string) {
    for (const c of this.claims.values()) if (c.userId === userId) return c;
    return null;
  }
  async createAtomically(input: {
    npi: string; userId: string; claimedAt: IsoDateTime;
  }) {
    const existing = this.claims.get(input.npi);
    if (existing) return { result: "conflict" as const, existing };
    const clinicianId = `clin-${++this.seq}`;
    this.claims.set(input.npi, { clinicianId, userId: input.userId, claimedAt: input.claimedAt, npi: input.npi });
    return { result: "created" as const, clinicianId };
  }

  async listManualReview(): Promise<ManualReviewEntry[]> {
    const out: ManualReviewEntry[] = [];
    for (const { state } of this.attempts.values())
      if (state.status === "manual_review")
        out.push({ npi: state.npi, userId: state.userId, reason: state.reason });
    return out;
  }
}

/* ------------------------------ wiring --------------------------------- */

export interface ConciergeDeps {
  store: ConciergeClaimStore;
  licence: LicenceMatcher;
  codes: OneTimeCodeProvider;
  /** In concierge mode the step-up is the founder's own review; the
   *  integrator injects the provider that reports it. None is invented
   *  here. */
  identityProof: IdentityProofProvider;
  notifier: OwnerNotifier;
  audit: AuditLog;
  /** Version string of the consent text the clinician accepted. */
  consentVersion: string;
  env?: Record<string, string | undefined>;
  now?: () => Date;
  newId?: () => string;
}

export interface ConciergeWiring {
  service: ClaimService;
  sessions: ClaimSessions;
  /** Clerk-backed session provider for requireSession/requireClaimedRecord. */
  authProvider: AuthProvider;
  operators: OperatorChecker;
  store: ConciergeClaimStore;
}

/** Builds the concierge ClaimService + sessions. The Clerk `auth` import is
 *  lazy so importing this module (e.g. in tests) never loads Clerk or needs
 *  a request context; the adapter wraps the repo's real Clerk server auth
 *  (@clerk/nextjs v6, same package apps/web/middleware.ts uses). */
export function buildConciergeClaimService(deps: ConciergeDeps): ConciergeWiring {
  const operators = operatorAllowlistFromEnv(deps.env ?? process.env);
  const service = new ClaimService({
    registry: deps.store,
    licence: deps.licence,
    codes: deps.codes,
    identityProof: deps.identityProof,
    notifier: deps.notifier,
    audit: deps.audit,
    now: deps.now ?? (() => new Date()),
    operators,
    policy: {
      mode: "concierge",
      requireStepUp: true,
      maxCodeAttempts: 3,
      consentVersion: deps.consentVersion,
    },
  });
  const sessions = new ClaimSessions(
    service, deps.store, deps.newId ?? (() => crypto.randomUUID()),
  );
  const authProvider = clerkAuthAdapter(async () => {
    const { auth } = await import("@clerk/nextjs/server");
    return auth();
  });
  return { service, sessions, authProvider, operators, store: deps.store };
}
