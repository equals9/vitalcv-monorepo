# VitalCV Proof Engine v0 — Lane 3 (2026-12-16)

Deterministic, dependency-free, $0/local-first evidence collection for the
**California physician assistant, barebones** case: NPPES + CA DCA/PA Board
(manual capture) + OIG LEIE → three-status gate → SHA-256 hash-chained,
optionally Ed25519-signed receipt.

**Law, enforced in code and tests, not just prose**

- Collection/provenance, never verification. NCQA certifies the verifier, not
  the record. `receiverDecision` is always `NOT_MADE_BY_VITALCV`.
- Exactly three gate statuses: `EVIDENCE_COMPLETE`, `INCOMPLETE`,
  `DRIFT_DETECTED`. No bare "Verified", no pre-credentialed / privileging-ready
  anywhere (a test scans the receipt).
- `EVIDENCE_COMPLETE` means every required lane collected definitive, fresh,
  non-synthetic evidence with no drift/conflict. **It is not clearance** — a
  complete packet can contain an exact-NPI OIG match, flagged
  `receiver-must-see` and kept in full. Negatives get equal dignity:
  `NOT_FOUND`, `UNAVAILABLE`, matches, and failures are all first-class records.
- Every record carries source, source owner, cadence, collection date,
  coverage window where one exists, collection owner, next-action owner,
  provenance (URL/file hash/artifact hash), and limitations.
- Synthetic fixtures are refused by the gate (`SYNTHETIC_NOT_EVIDENCE`).

## Run

```sh
npm test        # node --test, 14 tests, offline, synthetic fixtures only
```

Node ≥20. No dependencies, no build step: ESM JS + `src/index.d.ts` shared
contract (chosen over TypeScript so it drops into the monorepo without tooling
fights; the .d.ts is the contract to port if the repo wants TS source).

## Usage (production wiring is explicit)

```js
import { NppesClient, LeieAdapter, ProofEngine, signerFromEnv, downloadLeieCsv } from '@vitalcv/proof-engine';
import { readFile } from 'node:fs/promises';

const engine = new ProofEngine({
  nppesClient: new NppesClient(),                       // live public CMS API v2.1
  leieAdapter: new LeieAdapter({
    loadDataset: async () => ({
      text: await readFile('./data/UPDATED.csv', 'utf8'), // downloaded monthly, stored locally
      coverageThrough: '2026-11-30',                     // REQUIRED, from OIG's file label
      fileLabel: '11-2026 Updated LEIE Database',
    }),
  }),
});
const { records, gate, receipt } = await engine.collectCaPa({
  npi, caPaLicense,
  dcaCapture,                    // human capture object, or null → MANUAL_CAPTURE_REQUIRED work item
  previousRecords, previousReceiptHash,
  signer: signerFromEnv(),       // VITALCV_PROOF_SIGNING_KEY_PEM / _ID; null = honest unsigned hash
});
```

## Sources and their real limits (checked 2026-12-16)

### NPPES — CMS NPI Registry Read API v2.1
`https://npiregistry.cms.hhs.gov/api/?version=2.1&number=…`, no key.
Official help: https://npiregistry.cms.hhs.gov/api-page — "The API retrieves
data from NPPES daily" and "Issuance of an NPI does not ensure or validate
that the Health Care Provider is Licensed or Credentialed."
**Correction to our 2026-12-04 spec:** it said "queried live, weekly CMS
registry." For the API lane CMS says daily retrieval; weekly/monthly is the
downloadable dissemination files. Code and cadence string use the CMS wording.
Fields are provider self-reported. Client: injectable fetch, NPI check-digit
validation (Luhn + 80840) before any network call, serializing rate limiter
(350 ms default), 24 h cache that preserves the original `collectedAt`,
timeout, retry only on network/5xx, **429 is a hard stop, never looped on**.
Data minimization: practice city/state/ZIP only — phone, street, gender dropped.

### OIG LEIE — downloadable database
https://oig.hhs.gov/exclusions/leie-database-supplement-downloads/ and
https://oig.hhs.gov/exclusions/leie-quick-tips-instructions/ — updated by the
10th monthly; files include all actions taken during the **prior month**
(e.g. the 12-10-2026 update is the 11-2026 file, through end of November);
reinstated parties removed; SSN/EIN omitted (Privacy Act), and OIG says
downloadable-file users must confirm specific individuals via its Online
Searchable Database. VitalCV collects no SSN, so that step is flagged open on
every packet (`LEIE_OIG_ONLINE_CONFIRMATION_OPEN`).
Code: RFC-4180 parser, exact 18-column schema check (drift = stop, don't
guess), DOB/street address dropped at parse, zero-filled NPI/dates → null,
`coverageThrough` **required from the operator** (the CSV doesn't state its
window; we will not infer one), stale-coverage gate check, exact-NPI then
exact normalized name matching — **no fuzzy matching**, name hits are
unresolved `POSSIBLE_NAME_MATCH` and make the gate incomplete. Most LEIE rows
carry no NPI, so name keys are mandatory; NPI-only screening is refused.
LEIE is one list: SAM.gov, state Medicaid lists, NPDB are separate gates.

### CA DCA / Physician Assistant Board — manual capture, no fake API
The Board certifies the DCA site as reflecting its primary-source data,
"updated by DCA each evening, except Sunday"
(https://www.pab.ca.gov/forms_pubs/primarysource.pdf).
**This package does not scrape DCA/BreEZe and calls no undocumented
endpoint.** Our 2026-12-04 research left iServices/publicLicDelta unverified;
until a sanctioned route is granted in writing, a named human reads the
public DCA License Search, saves the artifact, and `ingestManualCapture()`
validates it: official `*.ca.gov` URL, named capturer, SHA-256 of the saved
page/PDF, status **verbatim**, expiration date, and
`publicDisclosures: []` ("page showed none") vs `null` ("not captured") kept
distinct. No capture → `MANUAL_CAPTURE_REQUIRED` work item with instructions,
never a blank or a pass.

## Gate, drift, receipt

- Definitive outcomes: NPPES `FOUND`, DCA `FOUND`, LEIE `NO_MATCH_IN_FILE` or
  `MATCH_BY_NPI`. Everything else, stale collection (operational defaults:
  NPPES/DCA 30 d, LEIE 45 d + 75 d coverage — **VitalCV policy, not NCQA
  rules**), missing LEIE window, or synthetic data → incomplete reasons with
  owners. Drift (field/outcome changes vs. previous snapshot, plus
  cross-source name/CA-license conflicts) takes precedence:
  `DRIFT_DETECTED`, with incompleteness still listed. Innocent causes
  (marriage, stale self-reported NPPES license) are noted; a human decides.
- Flags, never verdicts: OIG match/possible match, DCA status not
  Current/Active (verbatim shown), past expiration date, disclosures present,
  NPPES status ≠ A, non-individual NPI, no 363A* PA taxonomy.
- Receipt: canonical JSON (sorted keys) → `contentHash` → `chainHash` over
  previous receipt. **Hash ≠ signature:** a hash is tamper-evidence anyone can
  compute; the optional Ed25519 signature binds it to a key holder. Key comes
  from environment/secret store only; no secrets in this package. Unsigned
  receipts say so on their face. `verifyReceipt()` checks bytes and, if given
  a public key, the signature — intact never means the clinician is verified.

## Live smoke: deliberately not run

No live NPPES call was made in this lane. The synthetic test NPI is
check-digit-valid by construction and could in principle collide with an
assigned NPI; an invalid NPI is rejected client-side before the network, so
it would prove nothing. First live call should be a consented real run (or a
CMS-published example) at integration time, with the response shape diffed
against `normalizeNppesResult`.

## Repo integration paths (not done here — no GitHub writes in this lane)

Per the 2026-12-11 integration plan, canonical repo is
`equals9/vitalcv-monorepo` (`apps/web` Next.js; no usable local checkout on
this machine yet), and the 2026-12-04 spec keeps `packages/psv`,
`packages/evidence`, event audit schemas.

1. Land as `packages/proof-engine` (or fold into `packages/evidence` if its
   contract already matches `src/index.d.ts` — audit first, don't duplicate).
2. Server-only callers: an API route / job in `apps/web` or `apps/api` owns
   fetch, the local LEIE file, cache, and the signing key env vars. Never
   ship the LEIE CSV or key to the client.
3. Storage: evidence records + receipts in VitalCV's own perimeter only;
   Astrolabe bridge gets pointers (existence, gate status, last touch), never
   copies — per the 2026-12-05 machinery-joined/data-separated amendment.
4. Heartbeat cron ($0): monthly LEIE download after the 10th (operator
   confirms the file label → `coverageThrough`), NPPES re-collection,
   `detectDrift` vs. last snapshot, DCA re-capture work items before expiry.
5. UI copy gate: packet/receipt machinery stays internal/audit-facing unless
   the Experience Constitution is amended (EC-8/EC-9 conflict noted in the
   integration plan); every rendered row = field + source + cadence + date +
   owner, colour never alone.

## Blockers / honest gaps

- **No local monorepo checkout** — integration paths above are from the
  2026-12-11 plan, not verified against live repo code in this lane.
- **DCA is human-paced** by design until a sanctioned API exists; throughput
  is operator minutes per clinician.
- **LEIE coverage label is an operator step** each month (read OIG's page,
  set `coverageThrough`). Automating that read would be scraping-adjacent
  guesswork; a human confirming one date monthly is the honest cost.
- **Signing key management** (generation, storage, rotation, public-key
  publication) is a deployment decision not made here; unsigned until then.
- Out of this lane's scope, still owed by the 2026-12-04 spec §4: CMS PECOS
  quarterly file, NCCPA Verify PA-C capture, 1-page printable PDF Exact
  Packet, #946 not-found contract check against the repo. The record/gate
  contract here is built to absorb those lanes as new sourceIds.
- Name matching is exact-only: misspellings, maiden names, and hyphenation
  variants in LEIE will be missed. That is stated on the record rather than
  papered over with fuzzy scores; widening keys is a policy decision with
  false-positive costs, for Chris/receiver input.
- Connection #1 remains the venture gate. This engine makes the packet
  correct; it does not substitute for the call.
