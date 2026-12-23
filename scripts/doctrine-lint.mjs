#!/usr/bin/env node
/**
 * doctrine-lint.mjs — Canon 2026-12-20 claim-discipline gate (Wave-1 Step 1).
 *
 * Dependency-free Node script. Two tiers:
 *
 *  GATE (exit 1 on any hit) — the #1518 slice tree only:
 *    apps/web/lib/vitalcv/**, apps/web/components/vitalcv/**,
 *    apps/web/app/preview/**, apps/web/app/preview-review/**,
 *    apps/web/styles/vitalcv.css, apps/web/__tests__/vitalcv-preview*.test.ts
 *
 *  REPORT (informational, never fails) — the rest of apps/web. Main carries
 *  pre-existing debt (e.g. lib/directory/sitemap-seed.json, _archive pages).
 *  That debt is counted and summarised here, NOT silently fixed and NOT
 *  allowed to poison the slice gate (same isolation principle as the scoped
 *  Vitest suites vs main's 37 pre-existing test failures).
 *
 * Rules:
 *  (a) Banned claim strings (case-insensitive, hyphen/space tolerant):
 *        "verified once, accepted everywhere", "pre-credentialed",
 *        "pre-verified", "privileging-ready", "instant credentialing",
 *        "start in days", "all 50 states", and bare "verified authority"
 *        phrasing — Canon 2026-12-20 §3: receipts are EVIDENCE with
 *        provenance, never the receiver's verification.
 *  (b) Green hex tokens: a hex whose green channel dominates red and blue
 *      by >= 24 (of 255). Canon design law: near-monochrome ink on white,
 *      single navy accent, amber/red status words only — no green anywhere.
 *  (c) Unmasked 10-digit NPIs: standalone 10-digit sequences starting 1 or 2
 *      that pass the NPI Luhn check (80840 prefix). The public repo holds
 *      code + synthetic fixtures only (Canon §6).
 *
 * NPI ALLOWLIST (synthetic fixtures only — extend deliberately, never to
 * silence a real clinician's number):
 *   - 1234567893 — the canonical CMS example / fixture NPI used across the
 *     slice-2 suites and the 2026-12-17 live NPPES smoke (returned
 *     NOT_FOUND, the honest result).
 *   The allowlist is number-based, not path-based: test files are scanned
 *   too, and only the fixture number above is allowed anywhere.
 *
 * Usage: node scripts/doctrine-lint.mjs [--root <repoRoot>]
 * Exit:  0 slice clean · 1 slice violations · 2 usage/io error
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const rootFlag = args.indexOf('--root');
const repoRoot =
  rootFlag >= 0
    ? resolve(args[rootFlag + 1])
    : resolve(fileURLToPath(new URL('..', import.meta.url)));

const gateHits = [];
const legacyHits = [];

const SLICE_PREFIXES = [
  'apps/web/lib/vitalcv/',
  'apps/web/components/vitalcv/',
  'apps/web/app/preview/',
  'apps/web/app/preview-review/',
  'apps/web/styles/vitalcv.css',
  'apps/web/__tests__/vitalcv-preview',
];
const inSlice = (rel) => SLICE_PREFIXES.some((p) => rel.startsWith(p));

function record(rule, file, line, text) {
  const rel = relative(repoRoot, file);
  const hit = { rule, file: rel, line, text: text.trim().slice(0, 120) };
  (inSlice(rel) ? gateHits : legacyHits).push(hit);
}

function* walk(dir, exts) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name === '.next' || e.name === '.git') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p, exts);
    else if (exts.some((x) => e.name.endsWith(x))) yield p;
  }
}

const linesOf = (file) => readFileSync(file, 'utf8').split(/\r?\n/);

/* ---------------- (a) banned claim strings ---------------- */

const BANNED = [
  { label: 'verified once, accepted everywhere', re: /verified\s+once,?\s+accepted\s+everywhere/i },
  { label: 'pre-credentialed', re: /pre[-\s]?credentialed/i },
  { label: 'pre-verified', re: /pre[-\s]?verified/i },
  { label: 'privileging-ready', re: /privileging[-\s]?ready/i },
  { label: 'instant credentialing', re: /instant\s+credentialing/i },
  { label: 'start in days', re: /start\s+in\s+days/i },
  { label: 'all 50 states', re: /all\s+50\s+states/i },
  { label: 'verified authority (bare)', re: /verified\s+authority/i },
];

for (const dir of ['app', 'components', 'lib'].map((d) => join(repoRoot, 'apps/web', d))) {
  for (const file of walk(dir, ['.ts', '.tsx', '.md', '.txt'])) {
    if (file.includes('__tests__')) continue;
    linesOf(file).forEach((line, i) => {
      for (const b of BANNED) if (b.re.test(line)) record(`banned-claim:${b.label}`, file, i + 1, line);
    });
  }
}

/* ---------------- (b) green hex tokens ---------------- */

function isGreenHex(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length === 8) h = h.slice(0, 6);
  if (h.length !== 6) return false;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return g - r >= 24 && g - b >= 24;
}

const hexRe = /#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g;
for (const dir of ['app', 'components'].map((d) => join(repoRoot, 'apps/web', d))) {
  for (const file of walk(dir, ['.css', '.ts', '.tsx'])) {
    linesOf(file).forEach((line, i) => {
      for (const m of line.matchAll(hexRe)) {
        if (isGreenHex(m[0])) record(`green-token:${m[0]}`, file, i + 1, line);
      }
    });
  }
}
const cssFile = join(repoRoot, 'apps/web/styles/vitalcv.css');
try {
  if (statSync(cssFile).isFile()) {
    linesOf(cssFile).forEach((line, i) => {
      for (const m of line.matchAll(hexRe)) {
        if (isGreenHex(m[0])) record(`green-token:${m[0]}`, cssFile, i + 1, line);
      }
    });
  }
} catch { /* slice css absent — nothing to scan */ }

/* ---------------- (c) unmasked 10-digit NPIs ---------------- */

const NPI_ALLOWLIST = new Set(['1234567893']);

function npiLuhnValid(digits) {
  const full = '80840' + digits;
  let sum = 0;
  let dbl = false;
  for (let i = full.length - 1; i >= 0; i--) {
    let d = full.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

const npiRe = /\b[12]\d{9}\b/g;
for (const file of walk(join(repoRoot, 'apps/web'), ['.ts', '.tsx', '.md', '.json', '.txt'])) {
  linesOf(file).forEach((line, i) => {
    for (const m of line.matchAll(npiRe)) {
      if (NPI_ALLOWLIST.has(m[0])) continue;
      if (npiLuhnValid(m[0])) record(`unmasked-npi:${m[0]}`, file, i + 1, line);
    }
  });
}

/* ---------------- report ---------------- */

console.log('doctrine-lint — Canon 2026-12-20 gate (slice tier) + legacy report');
if (gateHits.length === 0) {
  console.log('GATE: CLEAN — no banned claims, green tokens, or unmasked NPIs in the #1518 slice tree.');
} else {
  console.log(`GATE: ${gateHits.length} violation(s) in the slice tree:`);
  for (const v of gateHits) console.log(`  [${v.rule}] ${v.file}:${v.line} — ${v.text}`);
}

if (legacyHits.length > 0) {
  const byFile = new Map();
  for (const v of legacyHits) byFile.set(v.file, (byFile.get(v.file) ?? 0) + 1);
  console.log(`LEGACY (pre-existing main debt, informational only): ${legacyHits.length} hit(s) in ${byFile.size} file(s); top:`);
  for (const [f, n] of [...byFile.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
    console.log(`  ${n}× ${f}`);
  }
  const banned = legacyHits.filter((v) => v.rule.startsWith('banned-claim'));
  for (const v of banned.slice(0, 10)) console.log(`  [${v.rule}] ${v.file}:${v.line} — ${v.text}`);
}

process.exit(gateHits.length === 0 ? 0 : 1);
