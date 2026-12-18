import { canonicalJson, normalizeCaPaLicense, normalizeName, parsePersonName } from './core.js';

export const GATE_STATUSES = Object.freeze(['EVIDENCE_COMPLETE', 'INCOMPLETE', 'DRIFT_DETECTED']);

/**
 * VitalCV OPERATIONAL re-collection defaults — not NCQA/Joint Commission freshness rules,
 * which bind the receiver's verification, not our collection. Override per deployment.
 */
export const DEFAULT_POLICY = Object.freeze({
  requiredSources: ['NPPES', 'CA_DCA_PA', 'OIG_LEIE'],
  maxAgeDays: { NPPES: 30, CA_DCA_PA: 30, OIG_LEIE: 45 },
  // A freshly downloaded old file is still old: monthly-by-the-10th + prior-month
  // window means coverage should never legitimately lag much past ~6 weeks.
  leieMaxCoverageAgeDays: 75,
});

const DEFINITIVE = {
  NPPES: ['FOUND'],
  CA_DCA_PA: ['FOUND'],
  OIG_LEIE: ['NO_MATCH_IN_FILE', 'MATCH_BY_NPI'], // a negative can be complete evidence; an unresolved name hit cannot
};

const TRACKED = {
  NPPES: ['nppesStatusVerbatim', 'firstName', 'lastName', 'credentialVerbatim', 'taxonomies', 'primaryPractice', 'lastUpdatedInNppes', 'deactivationDate'],
  CA_DCA_PA: ['licenseNumberNormalized', 'licenseeNameVerbatim', 'statusVerbatim', 'expirationDate', 'publicDisclosures'],
  OIG_LEIE: ['matchesByNpi', 'possibleNameMatches'],
};

/** Field-level drift between two snapshots of the same source. Outcome changes always count. */
export function detectDrift(previousRecords = [], currentRecords = []) {
  const drift = [];
  const prev = new Map(previousRecords.map((r) => [r.sourceId, r]));
  for (const cur of currentRecords) {
    const p = prev.get(cur.sourceId);
    if (!p) continue; // first sighting is not drift
    if (p.outcome !== cur.outcome) drift.push({ kind: 'OUTCOME_CHANGED', sourceId: cur.sourceId, field: 'outcome', previous: p.outcome, current: cur.outcome });
    for (const f of TRACKED[cur.sourceId] ?? []) {
      if (canonicalJson(p.fields?.[f] ?? null) !== canonicalJson(cur.fields?.[f] ?? null)) {
        drift.push({ kind: 'FIELD_CHANGED', sourceId: cur.sourceId, field: f, previous: p.fields?.[f] ?? null, current: cur.fields?.[f] ?? null });
      }
    }
  }
  return drift;
}

function crossSourceConflicts(byId) {
  const out = [];
  const n = byId.get('NPPES'), d = byId.get('CA_DCA_PA');
  if (n?.outcome === 'FOUND' && d?.outcome === 'FOUND') {
    const dca = parsePersonName(d.fields.licenseeNameVerbatim);
    const nppes = { firstName: normalizeName(n.fields.firstName).split(' ')[0] ?? '', lastName: normalizeName(n.fields.lastName) };
    if (dca.lastName && nppes.lastName && dca.lastName !== nppes.lastName) {
      out.push({ kind: 'CROSS_SOURCE_CONFLICT', field: 'lastName', nppes: nppes.lastName, caDca: dca.lastName, note: 'Name differences have innocent causes (marriage, hyphenation, stale NPPES). Flagged for a human, never auto-resolved.' });
    } else if (dca.firstName && nppes.firstName && dca.firstName !== nppes.firstName) {
      out.push({ kind: 'CROSS_SOURCE_CONFLICT', field: 'firstName', nppes: nppes.firstName, caDca: dca.firstName, note: 'Flagged for a human, never auto-resolved.' });
    }
    const caTax = (n.fields.taxonomies ?? []).filter((t) => t.state === 'CA' && t.license);
    for (const t of caTax) {
      if (normalizeCaPaLicense(t.license) !== d.fields.licenseNumberNormalized) {
        out.push({ kind: 'CROSS_SOURCE_CONFLICT', field: 'caLicenseNumber', nppes: t.license, caDca: d.fields.licenseNumber, note: 'NPPES license numbers are self-reported and often stale/typoed; DCA is the licensing record. Human decides.' });
      }
    }
  }
  return out;
}

function reviewFlags(byId, now) {
  const flags = [];
  const n = byId.get('NPPES'), d = byId.get('CA_DCA_PA'), l = byId.get('OIG_LEIE');
  if (l && ['NO_MATCH_IN_FILE','MATCH_BY_NPI','POSSIBLE_NAME_MATCH'].includes(l.outcome)) flags.push({ code: 'LEIE_OIG_ONLINE_CONFIRMATION_OPEN', severity: 'gap', detail: 'OIG requires downloadable-file results to be confirmed for specific individuals via its Online Searchable Database (SSN/EIN). VitalCV collects no SSN; receiver/clinician step remains open.' });
  if (l?.outcome === 'MATCH_BY_NPI') flags.push({ code: 'OIG_LEIE_MATCH_BY_NPI', severity: 'receiver-must-see', detail: 'Exact-NPI row in the LEIE file on this record. VitalCV reports it in full and decides nothing.' });
  if (l?.outcome === 'POSSIBLE_NAME_MATCH') flags.push({ code: 'OIG_LEIE_POSSIBLE_NAME_MATCH', severity: 'receiver-must-see', detail: 'Exact name hit(s) with no NPI confirmation. Unresolved — may be a different person.' });
  if (d?.outcome === 'FOUND') {
    if (!/^(current|active)$/i.test(String(d.fields.statusVerbatim).trim())) flags.push({ code: 'CA_LICENSE_STATUS_VERBATIM', severity: 'receiver-must-see', detail: `DCA status printed as "${d.fields.statusVerbatim}" — not interpreted by VitalCV.` });
    if (Date.parse(d.fields.expirationDate) < now.getTime()) flags.push({ code: 'CA_LICENSE_EXPIRATION_DATE_PAST', severity: 'receiver-must-see', detail: `Expiration date on capture: ${d.fields.expirationDate}.` });
    if (Array.isArray(d.fields.publicDisclosures) && d.fields.publicDisclosures.length) flags.push({ code: 'CA_PUBLIC_DISCLOSURES_PRESENT', severity: 'receiver-must-see', detail: `${d.fields.publicDisclosures.length} public disclosure(s) on the capture, kept verbatim.` });
    if (d.fields.publicDisclosures === null) flags.push({ code: 'CA_DISCLOSURES_NOT_CAPTURED', severity: 'gap', detail: 'Capture did not record the disclosures section; [] and null are different facts.' });
  }
  if (n?.outcome === 'FOUND') {
    if (n.fields.nppesStatusVerbatim && n.fields.nppesStatusVerbatim !== 'A') flags.push({ code: 'NPPES_STATUS_NOT_A', severity: 'receiver-must-see', detail: `NPPES status "${n.fields.nppesStatusVerbatim}" (A=active, D=deactivated in CMS terms).` });
    if (n.fields.enumerationType && n.fields.enumerationType !== 'NPI-1') flags.push({ code: 'NPPES_NOT_INDIVIDUAL', severity: 'receiver-must-see', detail: `Enumeration type ${n.fields.enumerationType}; a clinician record expects NPI-1.` });
    if (!(n.fields.taxonomies ?? []).some((t) => String(t.code ?? '').startsWith('363A'))) flags.push({ code: 'NO_PA_TAXONOMY_IN_NPPES', severity: 'gap', detail: 'No 363A* (physician assistant) taxonomy self-reported in NPPES. Taxonomy is self-reported; absence proves little, so it is a flag, not a gate failure.' });
  }
  return flags;
}

/**
 * The deterministic gate. Exactly three statuses, ever.
 * EVIDENCE_COMPLETE = every required lane collected a definitive, fresh, non-synthetic
 * record and nothing drifted or conflicts. It is NOT clearance, eligibility, or a
 * verification result: a complete packet can contain an OIG match, flagged in full.
 * Precedence: DRIFT_DETECTED > INCOMPLETE (incompleteness reasons still listed).
 */
export function evaluateGate({ records = [], previousRecords = [], now = new Date(), policy = DEFAULT_POLICY } = {}) {
  const at = now instanceof Date ? now : new Date(now);
  const byId = new Map(records.map((r) => [r.sourceId, r]));
  const incompleteReasons = [];
  for (const id of policy.requiredSources) {
    const r = byId.get(id);
    if (!r) { incompleteReasons.push({ sourceId: id, code: 'MISSING', detail: 'No record collected for a required lane.', nextActionOwner: 'VitalCV' }); continue; }
    if (r.provenance?.synthetic) incompleteReasons.push({ sourceId: id, code: 'SYNTHETIC_NOT_EVIDENCE', detail: 'Synthetic fixture refused as evidence.', nextActionOwner: 'VitalCV' });
    if (!(DEFINITIVE[id] ?? ['FOUND']).includes(r.outcome)) {
      incompleteReasons.push({ sourceId: id, code: `OUTCOME_${r.outcome}`, detail: `Outcome ${r.outcome} is not definitive evidence for this lane.`, nextActionOwner: r.nextActionOwner });
    }
    const maxAge = policy.maxAgeDays?.[id];
    const ageDays = (at.getTime() - Date.parse(r.collectedAt)) / 86_400_000;
    if (maxAge != null && ageDays > maxAge) incompleteReasons.push({ sourceId: id, code: 'STALE_COLLECTION', detail: `Collected ${Math.floor(ageDays)}d ago; operational re-collection default is ${maxAge}d (VitalCV policy, not an NCQA rule).`, nextActionOwner: 'VitalCV' });
    if (id === 'OIG_LEIE' && !r.coverage?.through) incompleteReasons.push({ sourceId: id, code: 'LEIE_COVERAGE_WINDOW_MISSING', detail: 'LEIE record without its prior-month coverage window is not printable evidence.', nextActionOwner: 'VitalCV' });
    if (id === 'OIG_LEIE' && r.coverage?.through && policy.leieMaxCoverageAgeDays != null) {
      const covAge = (at.getTime() - Date.parse(r.coverage.through)) / 86_400_000;
      if (covAge > policy.leieMaxCoverageAgeDays) incompleteReasons.push({ sourceId: id, code: 'LEIE_COVERAGE_STALE', detail: `LEIE coverage ends ${r.coverage.through} (${Math.floor(covAge)}d ago); download the current monthly file.`, nextActionOwner: 'VitalCV' });
    }
  }
  const drift = [...detectDrift(previousRecords, records), ...crossSourceConflicts(byId)];
  const status = drift.length ? 'DRIFT_DETECTED' : incompleteReasons.length ? 'INCOMPLETE' : 'EVIDENCE_COMPLETE';
  return {
    status, evaluatedAt: at.toISOString(), incompleteReasons, drift,
    reviewFlags: reviewFlags(byId, at),
    receiverDecision: 'NOT_MADE_BY_VITALCV',
    meaning: 'Collection/provenance status only. NCQA certifies the verifier, not the record; the receiver performs its own primary-source verification and makes every credentialing, privileging, and hiring decision.',
  };
}
