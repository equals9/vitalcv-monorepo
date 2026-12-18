# vitalcv-claim — Claim / Today / Record (Slice 3, review-scoped, NOT wired live)

Integrated 2026-12-17 from lane4-claim-today-record (live-parallel-2026-12-16).
Ports/interfaces and domain logic only. **No real identity, licence, or
one-time-code provider is wired; no Next.js page mounts these factories.**
Claim fails closed until real providers are integrated (see lane README
wiring steps).

Founder-concierge wiring added 2026-12-17 (Chris's sprint ruling: the claim
path is founder-concierge — Chris reviews by hand; no new identity vendor,
no self-serve identity partner): `concierge-server.ts` builds the
ClaimService with the repo's real Clerk server auth behind
`clerkAuthAdapter`, an operator allowlist read from the env var named
`VITALCV_CLAIM_OPERATORS` (name only — no value in the repo), and a
`ConciergeClaimStore` port for the future fresh private store (interface +
in-memory test implementation only; NOT this repo's DB, NOT the SQL draft
below). `ClaimService.operatorDecision` is the operator approve/reject path
out of `manual_review`; it fails closed without an operator port or for a
non-operator caller. `components/vitalcv-claim/ConciergeQueue.tsx` is the
matching review-queue view. **All of it is unmounted: no `app/` route
imports it.**

## Placement (adapted to this repo's layout)

This repo's `apps/web` has no `src/lib` / `src/components` — code lives in
`apps/web/lib` and `apps/web/components`, with `@/*` mapped to `apps/web/*`.
The lane's `src/` prefix was therefore dropped; relative import depths are
unchanged (`components/vitalcv-claim/../../lib/vitalcv-claim`).

- Library: `apps/web/lib/vitalcv-claim/` (this folder)
- Components + route factories: `apps/web/components/vitalcv-claim/`
  (`FourDoors`, `TodayView`, `RecordView`, `ClaimFlow`, `routes`,
  `ConciergeQueue` — unmounted)
- Tests: repo Vitest setup under `apps/web/__tests__/`
  (`vitalcv-claim-lane4.test.ts`, the lane's 17 tests ported from node:test;
  `vitalcv-claim-concierge.test.ts`, 8 founder-concierge tests). Run with
  `pnpm --filter @vitalcv/web exec vitest run __tests__/vitalcv-claim-lane4.test.ts __tests__/vitalcv-claim-concierge.test.ts`
- DB: `db/0001_claim_today_record.sql.draft` in this folder — **DRAFT ONLY,
  never applied, not a Prisma migration.**

## Route decision

Checked for collisions: `apps/web/app/` has no `today/`, `record/`, `claim/`,
or `begin/` directory on main @ 6847baa, so the lane's intended `/today` and
`/record` paths do not collide. They are still **not mounted**: mounting
requires real licence / code / step-up providers behind the ports, which
are explicitly out of scope for this slice. The founder-concierge server
wiring (`concierge-server.ts`) exists but is likewise unmounted.
`routes.tsx` keeps the `makeTodayPage` / `makeRecordPage` factories with
injected deps for the integrator.

## Import extensions — resolved the repo-consistent way (2026-12-17)

The lane originally imported siblings with explicit `.ts`/`.tsx` extensions
(required by its `node --test` runner). Evidence from the wider repo:
`apps/web` source uses extensionless imports throughout, and
`apps/web/tsconfig.json` does not set `allowImportingTsExtensions` (the flag
appears only in `packages/trust-state/tsconfig.test.json`, a package test
config — not in apps/web). So the extensions were stripped to match repo
style, and the lane tests were ported to the repo Vitest setup under
`apps/web/__tests__/` (the same port lane 5 made for cv-consent), since
plain `node --test` cannot resolve extensionless TS. Scoped typecheck of
this slice against the unmodified `apps/web/tsconfig.json` passes clean;
the repo-wide typecheck was not run for this slice.

## Invariants (from the lane, preserved verbatim)

- Statuses only `EVIDENCE_COMPLETE` / `INCOMPLETE` / `DRIFT_DETECTED`.
- No bare "Verified" status label; no banned copy strings.
- NPI alone never claims; self-serve claim without step-up fails closed.
- Licence numbers, codes, and contact destinations are never audit-logged.
- Synthetic fixtures only; no real clinician data.
