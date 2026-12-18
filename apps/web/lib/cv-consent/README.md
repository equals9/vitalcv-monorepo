# CV / consent / deadlines / Node admin domain (Lane 5 integration)

Pure TypeScript domain code for the two-layer clinician CV, per-submission
consent, deadline clocks, and the manual Node operator surface. Integrated
from the 2026-12-16 Lane 5 parallel lane as a new `apps/web/lib` namespace —
the repo's existing consent code covers different domains (agent execution
consent in `lib/agent/consent`, contact permission in
`lib/clinician-notifications`), and no two-layer CV model, exact-hash
per-submission consent ledger, or hashed CV share-token implementation
existed. Nothing here is wired to a route, persistence, or auth yet.

## Layout

- `cv/model.ts` — two-layer dated/versioned CV model (`immutable_past`,
  `volatile_present`, `clinician_words`), exact field-selected views, gaps,
  diff. `cv/render.ts` — escaped HTML/print + JSON render; PDF is an
  interface only (`PdfNotConfiguredError` when no renderer is configured —
  a PDF is never fabricated).
- `consent/ledger.ts` — visibility (Matches/Board/public default off),
  consent to a seen object (exact previewed content hash), narrow-vs-broaden
  rules, computed expiry, delivery/view log, revoke, emergency stop.
- `consent/share-tokens.ts` — **server-only**: 256-bit share tokens stored
  only as SHA-256 hashes, timing-safe verification bound to live consent.
  It imports `node:crypto` (via `shared/canonical.ts`); client components
  must import the browser-safe modules directly, never `index.ts`.
- `deadlines/clocks.ts` — clocks only from stated expiries or explicitly
  entered deadlines; sourced-rule interface; reminder dispatch requires
  opt-in, an address, a real `EmailProvider`, and a returned provider
  message ID before anything is called sent.
- `admin/operator.ts` — manual Node admin: claimed/stuck queue, stage
  owners, hand-made connections (no matching algorithm or score),
  consent-gated submission, evidenced starts. `feeOnStart` returns `null`
  until an evidenced, confirmed start plus agreed terms exist; terms are
  supplied per connection, never hardcoded; the clinician fee is always 0.
- `data/export-delete.ts` — export manifest/checksum and delete
  orchestration (revokes shares first; reports retained records with
  repository-stated reasons) behind a repository interface.
- `db/0001_lane5_draft.sql` — **UNAPPLIED DRAFT ONLY.** Do not run it.
  Reconcile against the canonical Prisma schemas and author a reviewed
  migration before anything is applied.

Presentational React views live in `apps/web/components/cv-consent/`
(`CvDocumentView`, `ConsentViews`, `DeadlineAndAdminViews`). They are not
mounted on any route; the live app must supply authenticated data, server
actions, authorization, and persistence. Admin surfaces must sit behind
the existing Clerk + DB-role `platformAdmin` gate.

Tests: `apps/web/__tests__/cv-consent-{cv,consent,deadlines-admin-data}.test.ts`
(synthetic specimen fixtures only — no real clinician data).
