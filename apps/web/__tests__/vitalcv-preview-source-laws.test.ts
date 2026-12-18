import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Ported from the lane-2 design-cover suite
 * (live-parallel-2026-12-16/lane2-design-cover/tests/source-laws.test.mjs,
 * node:test) to the repo's Vitest conventions.
 *
 * Scope change from the lane original: the lane suite walked the whole
 * standalone apps/web tree. Here the walk is scoped to this slice's own
 * files only — lib/vitalcv, components/vitalcv, app/preview,
 * app/preview-review, plus the slice stylesheet styles/vitalcv.css.
 *
 * One assertion changed with the wiring: the lane original required the
 * unconfigured provider's "not connected" sentence. The provider is now
 * wired to NPPES, so the law is restated as what must remain true —
 * honest `unavailable` results and no specimen fallback.
 */
const WEB_ROOT = path.resolve(__dirname, '..');
const SLICE_DIRS = ['lib/vitalcv', 'components/vitalcv', 'app/preview', 'app/preview-review'];
const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.css']);

function walk(dir: string): string[] {
  return fs.readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return fs.statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const files = SLICE_DIRS.flatMap((d) => walk(path.join(WEB_ROOT, d)))
  .filter((p) => CODE_EXTENSIONS.has(path.extname(p)))
  .map((p) => ({ path: p, text: fs.readFileSync(p, 'utf8') }));
const cssPath = path.join(WEB_ROOT, 'styles/vitalcv.css');
const cssText = fs.readFileSync(cssPath, 'utf8');
const all = [...files.map((f) => f.text), cssText].join('\n');
const css = cssText;
const stripCssComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

describe('vitalcv slice source laws (ported lane suite, slice-scoped)', () => {
  it('locked cover copy is exact', () => {
    expect(all).toContain(
      'Your clinician record, CV, and career deadlines — in one private place.',
    );
    expect(all).toContain(
      "Free for clinicians · Employers can't see you unless you turn Matches on.",
    );
    expect(all).toContain(
      'gathers your public professional information, shows where every fact came from',
    );
  });

  it('no verification claim, no selling copy, no fixture in production', () => {
    expect(all).not.toMatch(/\bverified\b/i);
    expect(all).not.toMatch(/privileging-ready|all 50 states|never repeated|instant underwrit/i);
    expect(all).not.toMatch(/Fixture Clinician|Example Clinic/);
    expect(all).not.toMatch(/fixtures\.mjs|from ["'][^"']*tests\//);
  });

  it('provider is wired to NPPES and stays honest when it cannot read it', () => {
    const provider = files.find((f) => f.path.endsWith('provider.server.ts'))?.text ?? '';
    expect(provider).toContain('NppesClient');
    expect(provider).toContain('@vitalcv/proof-engine');
    expect(provider).toContain('kind: "unavailable"');
    // No specimen fallback may creep back in beside the real provider.
    expect(provider).not.toMatch(/Fixture Clinician|Example Clinic/);
  });

  it('banned visual effects absent from CSS', () => {
    expect(stripCssComments).not.toMatch(
      /gradient|blur\(|box-shadow|text-shadow|pulse|shimmer|confetti|rotateX|rotateY|perspective|backdrop-filter|scroll-snap/i,
    );
  });

  it('no green: no green-dominant hex in CSS', () => {
    for (const hex of stripCssComments.match(/#[0-9a-f]{6}\b/gi) ?? []) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      expect(g > r + 20 && g > b + 20, `${hex} is green-dominant`).toBe(false);
    }
  });

  it('motion: reduced-motion honoured, no scroll hijack anywhere', () => {
    expect(css).toContain('prefers-reduced-motion: reduce');
    expect(css).toContain('prefers-reduced-motion: no-preference');
    expect(all).not.toMatch(/onWheel|preventDefault\(\)[\s\S]{0,40}scroll|scrollTo\(|scroll-behavior:\s*smooth/);
    expect(css).toContain('@supports (animation-timeline: view())');
  });

  it('a11y affordances present', () => {
    expect(css).toContain(':focus-visible');
    expect(css).toContain('forced-colors');
    for (const id of ['vcv-npi', 'vcv-name', 'vcv-state', 'vcv-specialty']) {
      expect(all, `label for ${id}`).toContain(`htmlFor="${id}"`);
      expect(all, `field ${id}`).toContain(`id="${id}"`);
    }
    expect(all).toContain('role="alert"');
    expect(all).toContain('aria-current');
    expect(all).toContain('Skip to the main content');
  });

  it('honest states and corrections exist in the preview', () => {
    for (const needle of [
      'Public preview — not your private VitalCV record yet',
      'This isn',
      'out of date, or wrong at the source',
      'not checked yet',
      'more than a day old',
      'No public listing found',
      "can&apos;t be read right now",
      'will not pick a person for you',
      'No correction has been submitted',
      'Claiming is not open from this preview yet',
    ]) {
      expect(all, needle).toContain(needle);
    }
  });

  it('status union in source is exactly the lawful three', () => {
    const preview = files.find((f) => f.path.endsWith('preview.ts'))?.text ?? '';
    const union = preview.match(/export type EvidenceStatus =([\s\S]*?);/)?.[1] ?? '';
    expect([...union.matchAll(/"([A-Z_]+)"/g)].map((m) => m[1]).sort()).toEqual(
      ['DRIFT_DETECTED', 'EVIDENCE_COMPLETE', 'INCOMPLETE'],
    );
  });

  it('text contrast >= 7:1 in light and dark', () => {
    const lum = (hex: string) => {
      const c = [1, 3, 5]
        .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a: string, b: string) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    for (const [fg, bg] of [
      ['#141414', '#ffffff'], ['#3d3d3d', '#ffffff'], ['#555555', '#ffffff'],
      ['#1b3a6b', '#ffffff'], ['#ffffff', '#1b3a6b'],
      ['#f2f2f2', '#111111'], ['#d4d4d4', '#111111'], ['#bdbdbd', '#111111'],
      ['#a9c2ec', '#111111'], ['#111111', '#a9c2ec'],
    ]) {
      expect(css.toLowerCase(), `${fg} declared`).toContain(fg);
      expect(ratio(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(7);
    }
  });
});
