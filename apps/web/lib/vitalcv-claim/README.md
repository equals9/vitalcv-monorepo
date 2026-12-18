# vitalcv-claim — Claim / Today / Record (Slice 3, review-scoped, NOT wired live)

Integrated 2026-12-17 from lane4-claim-today-record (live-parallel-2026-12-16).
Ports/interfaces and domain logic only. **No real identity, licence, or
one-time-code provider is wired; no server-deps module exists; no Next.js
page mounts these factories.** Claim fails closed until real providers are
integrated (see lane README wiring steps).

## Placement (adapted to this repo's layout)

This repo's `apps/web` has no `src/lib` / `src/components` — code lives in
`apps/web/lib` and `apps/web/components`, with `@/*` mapped to `apps/web/*`.
The lane's `src/` prefix was therefore dropped; relative import depths are
unchanged (`components/vitalcv-claim/../../lib/vitalcv-claim`).

- Library: `apps/web/lib/vitalcv-claim/` (this folder)
- Components + route factories: `apps/web/components/vitalcv-claim/`
  (`FourDoors`, `TodayView`, `RecordView`, `ClaimFlow`, `routes`)
- Tests: `apps/web/tests/vitalcv-claim/lane4.test.ts` (17 tests, `node --test`;
  `tests/**` is excluded from the repo vitest config, matching its node:test style)
- DB: `db/0001_claim_today_record.sql.draft` in this folder — **DRAFT ONLY,
  never applied, not a Prisma migration.**

## Route decision

Checked for collisions: `apps/web/app/` has no `today/`, `record/`, `claim/`,
or `begin/` directory on main @ 6847baa, so the lane's intended `/today` and
`/record` paths do not collide. They are still **not mounted**: mounting
requires a `server-deps.ts` with real ClaimRegistry / licence / code /
step-up providers, which are explicitly out of scope for this slice.
`routes.tsx` keeps the `makeTodayPage` / `makeRecordPage` factories with
injected deps for the integrator.

## Known integration caveat — import extensions

Lane imports use explicit `.ts`/`.tsx` extensions (required for the
`node --test` run). This repo uses extensionless imports everywhere and its
`apps/web/tsconfig.json` does not set `allowImportingTsExtensions`. Before a
Next build that includes these files, the integrator must either add
`"allowImportingTsExtensions": true` to `apps/web/tsconfig.json` (tsconfig
has `noEmit: true`, so this is compatible) or strip the extensions on
copy-in (which then breaks the node:test runner). Scoped typecheck of this
slice was run with that flag enabled and passes clean; the repo-wide
typecheck was not run for this slice.

## Invariants (from the lane, preserved verbatim)

- Statuses only `EVIDENCE_COMPLETE` / `INCOMPLETE` / `DRIFT_DETECTED`.
- No bare "Verified" status label; no banned copy strings.
- NPI alone never claims; self-serve claim without step-up fails closed.
- Licence numbers, codes, and contact destinations are never audit-logged.
- Synthetic fixtures only; no real clinician data.
