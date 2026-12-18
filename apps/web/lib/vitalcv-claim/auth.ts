/**
 * Session/auth boundary — assumptions, stated plainly.
 *
 * 1. The integration plan says review environments may lack a Clerk secret,
 *    so Clerk likely exists in equals9/vitalcv-monorepo, but this lane had
 *    no local checkout to confirm its version or wiring. Therefore: NO Clerk
 *    import, NO invented secrets or env names here. The integrator passes
 *    Clerk's server `auth` function into `clerkAuthAdapter` (one line, shown
 *    in README) or supplies any other provider behind the same interface.
 * 2. Authentication (who is signed in) is NOT identity proof (this account
 *    is this clinician). Claim still requires licence + controlled-contact
 *    code + step-up per claim.ts. A Clerk session alone opens no record.
 * 3. Authorization is server-side on every read: a session may read a
 *    private record only if the claim registry binds its userId to that NPI.
 *    Never trust a clinicianId/npi from the client, a URL, or Clerk metadata
 *    the client can influence.
 * 4. Preview routes are public and must use PublicPreview only.
 */
import type { ClaimRegistry } from "./claim.ts";

export interface Session { userId: string }
export interface AuthProvider { getSession(): Promise<Session | null> }

/** Adapter over an injected Clerk-like `auth()` — shape only, no dependency.
 *  Clerk v5/v6 server auth() is async and returns { userId: string | null };
 *  if the repo's version differs, adapt at the call site, not here. */
export function clerkAuthAdapter(
  auth: () => Promise<{ userId: string | null }>,
): AuthProvider {
  return {
    async getSession() {
      const { userId } = await auth();
      return userId ? { userId } : null;
    },
  };
}

export class UnauthorizedError extends Error {
  status = 401;
}
export class ForbiddenError extends Error {
  status = 403;
}

export async function requireSession(auth: AuthProvider): Promise<Session> {
  const s = await auth.getSession();
  if (!s) throw new UnauthorizedError("Sign in first.");
  return s;
}

/** The only door into private data: session + registry binding, checked
 *  server-side every time. Returns the clinicianId to load by. */
export async function requireClaimedRecord(
  auth: AuthProvider, registry: ClaimRegistry, npi: string,
): Promise<{ session: Session; clinicianId: string }> {
  const session = await requireSession(auth);
  const claim = await registry.findByNpi(npi);
  if (!claim || claim.userId !== session.userId)
    throw new ForbiddenError("This record is private."); // same answer either way: no existence leak
  return { session, clinicianId: claim.clinicianId };
}
