#!/usr/bin/env node
/**
 * capture-preview.mjs — rendered evidence for PR #1518 (Wave-1 Step 1).
 *
 * Boots the production server (`next start`) for @vitalcv/web with a dummy
 * DATABASE_URL and Clerk keys CLEARED (the preview routes render without a
 * live database — proven 2026-12-17 with `next dev`). Clerk keys are empty,
 * not placeholder: a fabricated pk_test_ key is rejected by the Clerk
 * middleware ("Publishable key not valid", observed 2026-12-21), while
 * empty keys match the repo's own e2e default mode and render fine.
 * Then captures, for both /preview-review and /preview:
 *
 *   desktop-1440.png    — 1440×900 viewport
 *   mobile-390.png      — 390×844 viewport
 *   reduced-motion.png  — 1440×900 with prefers-reduced-motion: reduce
 *
 * Output: artifacts/preview-screenshots/<route>-<name>.png
 *
 * Requires a prior `pnpm --filter @vitalcv/web build` (the staging-verify
 * workflow runs build before this script) and a Playwright Chromium browser
 * (`npx playwright install chromium` in apps/web). Set
 * PLAYWRIGHT_CHROMIUM_EXECUTABLE to use a specific Chromium binary.
 *
 * Usage: node scripts/capture-preview.mjs [--port 3100]
 * Exit:  0 all six captures written · 1 server or browser failure
 */

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const webDir = join(repoRoot, 'apps/web');
const outDir = join(repoRoot, 'artifacts/preview-screenshots');

const portFlag = process.argv.indexOf('--port');
const port = portFlag >= 0 ? Number(process.argv[portFlag + 1]) : 3100;
const base = `http://127.0.0.1:${port}`;

mkdirSync(outDir, { recursive: true });

const env = {
  ...process.env,
  DATABASE_URL:
    process.env.DATABASE_URL ??
    'postgresql://dummy:dummy@127.0.0.1:5432/dummy',
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? '',
  CLERK_SECRET_KEY: process.env.CLERK_SECRET_KEY ?? '',
  PORT: String(port),
};

function waitForServer(url, timeoutMs = 90_000) {
  const started = Date.now();
  return new Promise((resolvePromise, reject) => {
    const tick = async () => {
      try {
        const res = await fetch(url, { redirect: 'manual' });
        if (res.status < 500) return resolvePromise();
      } catch { /* not up yet */ }
      if (Date.now() - started > timeoutMs) {
        return reject(new Error(`server did not respond at ${url} within ${timeoutMs}ms`));
      }
      setTimeout(tick, 1000);
    };
    tick();
  });
}

const server = spawn('npx', ['next', 'start', '-H', '127.0.0.1', '-p', String(port)], {
  cwd: webDir,
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d));
server.stderr.on('data', (d) => (serverLog += d));

let exitCode = 0;
try {
  await waitForServer(`${base}/preview-review`);
  console.log(`capture-preview: server up at ${base}`);

  // Resolve Playwright through apps/web, where @playwright/test is a
  // declared dependency (pnpm's strict node_modules keeps it out of root).
  const { createRequire } = await import('node:module');
  const webRequire = createRequire(join(webDir, 'package.json'));
  const { chromium } = webRequire('@playwright/test');
  const launchOpts = { headless: true };
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) {
    launchOpts.executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  }
  const browser = await chromium.launch(launchOpts);

  const shots = [
    { name: 'desktop-1440', viewport: { width: 1440, height: 900 } },
    { name: 'mobile-390', viewport: { width: 390, height: 844 } },
    {
      name: 'reduced-motion',
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'reduce',
    },
  ];
  for (const route of ['preview-review', 'preview']) {
    for (const shot of shots) {
      const ctx = await browser.newContext({
        viewport: shot.viewport,
        reducedMotion: shot.reducedMotion ?? 'no-preference',
      });
      const page = await ctx.newPage();
      const res = await page.goto(`${base}/${route}`, { waitUntil: 'networkidle' });
      if (!res || res.status() >= 400) {
        throw new Error(`/${route} returned HTTP ${res?.status()}`);
      }
      // Suppress animation for the capture: cover sections settle via
      // scroll-driven animation (animation-timeline: view() in
      // styles/vitalcv.css), so a fullPage screenshot records below-fold
      // sections at their entry opacity (0.35, washed out) instead of
      // the finished state a reader sees. Scrolling first does not help
      // (returning to top resets entry state) and Playwright's
      // animations:'disabled' does not fast-forward scroll timelines —
      // both verified byte-identical to the washed capture 2026-12-21.
      // With animation suppressed the capture is byte-identical to the
      // reduced-motion render: final-state evidence. Motion itself is
      // judged live / by recording, not from these stills.
      await page.addStyleTag({ content: '* { animation: none !important; }' });
      const file = join(outDir, `${route}-${shot.name}.png`);
      await page.screenshot({ path: file, fullPage: true });
      console.log(`capture-preview: wrote ${file}`);
      await ctx.close();
    }
  }
  await browser.close();
} catch (err) {
  console.error(`capture-preview: FAILED — ${err.message}`);
  if (serverLog) console.error(`--- server log (tail) ---\n${serverLog.slice(-2000)}`);
  exitCode = 1;
} finally {
  server.kill('SIGTERM');
}
process.exit(exitCode);
