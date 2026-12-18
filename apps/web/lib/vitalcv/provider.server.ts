import type { PreviewProvider } from "./preview";

/**
 * THE wiring point — the only file the data lane needs to touch.
 *
 * Until a real public-source provider is wired in, this returns an honest
 * `unavailable`. It must never return specimen, cached-demo, or invented
 * clinician data: an empty truth ships, a plausible clinician does not.
 *
 * To wire: return the data lane's PreviewProvider implementation here
 * (server-side only; keys stay in server env, never in this package).
 */
const unconfiguredProvider: PreviewProvider = {
  async getByNpi() {
    return {
      kind: "unavailable",
      reason:
        "Public sources are not connected to this preview yet, so VitalCV cannot show a record honestly. Nothing was searched and no account was created.",
      sources: [],
    };
  },
  async searchByNameState() {
    return {
      kind: "unavailable",
      reason:
        "Public sources are not connected to this preview yet, so VitalCV cannot search honestly. Nothing was searched and no account was created.",
      sources: [],
    };
  },
};

export function getPreviewProvider(): PreviewProvider {
  return unconfiguredProvider;
}

/**
 * Claim route, once the auth/claim lane names it (e.g. "/claim").
 * Null renders the honest "claiming is not open here yet" ending instead
 * of a button that goes nowhere.
 */
export const CLAIM_BASE_HREF: string | null = null;

/** Signed-in returning door (Today), once auth names it. Null hides it. */
export const RETURNING_HREF: string | null = null;
