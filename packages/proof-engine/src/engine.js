import { baseRecord, validateNpi, ProofEngineError } from './core.js';
import { NPPES_SOURCE } from './nppes.js';
import { LEIE_SOURCE } from './leie.js';
import { ingestManualCapture, manualCaptureRequired } from './ca-dca.js';
import { evaluateGate, DEFAULT_POLICY } from './gate.js';
import { createReceipt } from './receipt.js';

function unavailable(source, err, collectedAt) {
  const { baseUrl, ...s } = source;
  return baseRecord({
    ...s, collectedAt, outcome: 'UNAVAILABLE', nextActionOwner: 'VitalCV (retry collection)',
    fields: { errorCode: err.code ?? 'UNKNOWN', error: err.message, retryable: Boolean(err.retryable), httpStatus: err.status ?? null },
    provenance: { mode: 'FAILED_COLLECTION' },
    limitations: ['A failed collection is recorded as a failure. It is never rendered as a negative, a blank, or a pass.'],
  });
}

/**
 * California PA, barebones, three lanes. Adapters are injected so every test runs
 * offline and production wiring is explicit at the call site.
 */
export class ProofEngine {
  constructor({ nppesClient, leieAdapter, policy = DEFAULT_POLICY, clock = () => new Date() } = {}) {
    if (!nppesClient || !leieAdapter) throw new ProofEngineError('ADAPTERS_REQUIRED', 'Inject nppesClient and leieAdapter; CA DCA is manual capture by design');
    Object.assign(this, { nppesClient, leieAdapter, policy, clock });
  }

  async collectCaPa({ npi, caPaLicense, firstName = null, lastName = null, dcaCapture = null, previousRecords = [], previousReceiptHash = null, signer = null }) {
    const v = validateNpi(npi);
    if (!v.valid) throw new ProofEngineError('INVALID_NPI', v.reasons.join('; '));
    const now = this.clock();
    const records = [];

    let nppes;
    try { nppes = await this.nppesClient.lookupByNpi(v.npi); }
    catch (e) { nppes = unavailable(NPPES_SOURCE, e, now); }
    records.push(nppes);

    // LEIE name keys: operator-supplied name wins; else the name NPPES printed (labelled by provenance on that record).
    const f = firstName ?? (nppes.outcome === 'FOUND' ? nppes.fields.firstName : null);
    const l = lastName ?? (nppes.outcome === 'FOUND' ? nppes.fields.lastName : null);
    try { records.push(await this.leieAdapter.screen({ npi: v.npi, firstName: f, lastName: l })); }
    catch (e) { records.push(unavailable(LEIE_SOURCE, e, now)); }

    records.push(dcaCapture ? ingestManualCapture(dcaCapture) : manualCaptureRequired({ caPaLicense, collectedAt: now }));

    const gate = evaluateGate({ records, previousRecords, now, policy: this.policy });
    const receipt = createReceipt({ subject: { npi: v.npi, caPaLicense: caPaLicense ?? null, scope: 'California physician assistant, three-lane barebones packet' }, records, gate, previousReceiptHash, issuedAt: now, signer });
    return { records, gate, receipt };
  }
}
