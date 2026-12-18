/**
 * Server-side claim sessions. The client holds only an opaque attempt id;
 * the authoritative ClaimState lives server-side, bound to the signed-in
 * userId. A forged or edited client state can therefore never skip the
 * licence, code, or step-up steps. Server actions must call this, never
 * ClaimService with a state object received from the browser.
 */
import { ClaimService } from "./claim.ts";
import type { CaLicenceDetails, ClaimState, ContactChannel } from "./claim.ts";

export interface ClaimAttemptStore {
  load(attemptId: string): Promise<{ userId: string; state: ClaimState } | null>;
  save(attemptId: string, userId: string, state: ClaimState): Promise<void>;
}

export class ClaimSessions {
  private svc: ClaimService;
  private store: ClaimAttemptStore;
  private newId: () => string;
  constructor(svc: ClaimService, store: ClaimAttemptStore, newId: () => string) {
    this.svc = svc; this.store = store; this.newId = newId; // newId: crypto.randomUUID
  }

  async start(npi: string, userId: string) {
    const state = await this.svc.start(npi, userId);
    const attemptId = this.newId();
    await this.store.save(attemptId, userId, state);
    return { attemptId, state };
  }

  private async owned(attemptId: string, userId: string): Promise<ClaimState> {
    const row = await this.store.load(attemptId);
    if (!row || row.userId !== userId)
      return { status: "rejected", npi: "", reason: "This claim attempt is not yours or has expired." };
    return row.state;
  }

  async submitLicence(attemptId: string, userId: string, d: CaLicenceDetails, c: ContactChannel, consent: boolean) {
    const s = await this.owned(attemptId, userId);
    const state = s.status === "rejected" && !s.npi ? s : await this.svc.submitLicence(s, d, c, consent);
    await this.store.save(attemptId, userId, state);
    return { attemptId, state };
  }
  async submitCode(attemptId: string, userId: string, code: string) {
    const s = await this.owned(attemptId, userId);
    const state = s.status === "rejected" && !s.npi ? s : await this.svc.submitCode(s, code);
    await this.store.save(attemptId, userId, state);
    return { attemptId, state };
  }
  async completeStepUp(attemptId: string, userId: string) {
    const s = await this.owned(attemptId, userId);
    const state = s.status === "rejected" && !s.npi ? s : await this.svc.completeStepUp(s);
    await this.store.save(attemptId, userId, state);
    return { attemptId, state };
  }
}
