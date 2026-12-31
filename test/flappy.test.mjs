import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { generateFlappySvg } from '../src/flappy.mjs';
import { parseDate, resolveRange, toISORangeStrings, trimWeeks } from '../src/dateRange.mjs';
import {
  validateColor,
  validateLevelColors,
  deriveBirdColors,
  mergeColorOverrides,
} from '../src/colors.mjs';
import { loadConfig, resolveColorsForTheme } from '../src/config.mjs';

// ---- Helper to create temp config files ----
async function withTempConfig(content, fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flapy-test-'));
  const file = path.join(dir, 'flapy.config.json');
  await fs.writeFile(file, typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
  try {
    return await fn(file, dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

// ===========================================================================
// Original SVG generator tests (keep them all passing)
// ===========================================================================

test('generates a valid SVG root with dimensions for supplied columns', () => {
  const svg = generateFlappySvg([[0, 1, 2, 3, 4, null, undefined]], {
    rows: 7,
    cellSize: 11,
    cellGap: 3,
    sets: [{ patterns: ['wave'], patternLength: 5, gapRows: 3 }],
  });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /width="11" height="95"/);
  assert.match(svg, /aria-label="GitHub contribution graph played as Flappy Bird"/);
});

test('uses a fallback grid when no columns are provided', () => {
  const svg = generateFlappySvg([]);
  assert.match(svg, /width="725" height="95"/);
});

test('clamps out-of-range contribution levels', () => {
  const svg = generateFlappySvg([[-4, 99]], { sets: [{ patterns: ['wave'], gapRows: 3 }] });
  // empty days are faint tiles over the scene
  assert.match(svg, /<rect x="0" y="0" width="11" height="11" rx="2\.5" fill="#ffffff" fill-opacity="0.055"\/>/);
  assert.match(svg, /<rect x="0" y="14" width="11" height="11" rx="2\.5" fill="#39d353"\/>/);
});

// ---- Theme tests ----

test('dark theme is the default and output is unchanged', () => {
  const defaultSvg = generateFlappySvg([[0, 1, 2, 3, 4]], {
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  const explicitDark = generateFlappySvg([[0, 1, 2, 3, 4]], {
    theme: 'dark',
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  assert.equal(defaultSvg, explicitDark);
  assert.match(defaultSvg, /stop-color="#070b24"/);
});

test('light theme output contains light palette colors', () => {
  const svg = generateFlappySvg([[0, 1, 2, 3, 4]], {
    theme: 'light',
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  assert.match(svg, /fill="#ffffff"/);
  assert.match(svg, /stop-color="#6fb1f2"/);
  assert.match(svg, /#9be9a8/);
  assert.match(svg, /#40c463/);
  assert.match(svg, /#30a14e/);
  assert.match(svg, /#216e39/);
  assert.doesNotMatch(svg, /stop-color="#070b24"/);
});

test('light theme has purple pipes (#8250df), dark does not', () => {
  const data = Array.from({ length: 10 }, () => [0, 1, 2, 3, 4, 0, 1]);
  const light = generateFlappySvg(data, {
    theme: 'light',
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  const dark = generateFlappySvg(data, {
    theme: 'dark',
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  assert.match(light, /#8250df/);
  assert.doesNotMatch(dark, /#8250df/);
});

test('auto theme contains prefers-color-scheme media query', () => {
  const svg = generateFlappySvg([[0, 1, 2, 3, 4]], {
    theme: 'auto',
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  assert.match(svg, /prefers-color-scheme:\s*light/);
  assert.match(svg, /<style>/);
  assert.match(svg, /class="flapy-auto-empty"/);
  assert.match(svg, /class="flapy-auto-sky0"/);
  assert.match(svg, /class="flapy-auto-stars"/);
  assert.match(svg, /#070b24/);
  assert.match(svg, /#ffffff/);
});

test('invalid theme throws a clear error', () => {
  assert.throws(
    () => generateFlappySvg([[0, 1]], { theme: 'neon' }),
    /Unknown theme "neon"\. Valid themes are: dark, light, auto\./
  );
});

test('no <script> tags in any theme output', () => {
  for (const theme of ['dark', 'light', 'auto']) {
    const svg = generateFlappySvg([[0, 1, 2, 3, 4]], {
      theme,
      sets: [{ patterns: ['wave'], gapRows: 3 }],
    });
    assert.doesNotMatch(svg, /<script/i, `theme "${theme}" must not contain <script>`);
  }
});

test('deterministic output: same input produces the same SVG', () => {
  const data = [[0, 1, 2, 3, 4, 0, 1]];
  for (const theme of ['dark', 'light', 'auto']) {
    const a = generateFlappySvg(data, { theme, seed: 42 });
    const b = generateFlappySvg(data, { theme, seed: 42 });
    assert.equal(a, b, `theme "${theme}" should be deterministic`);
  }
});

test('dark and light SVGs share no class names (id prefix isolation)', () => {
  const data = [[0, 1, 2, 3, 4, 0, 1]];
  const dark = generateFlappySvg(data, { theme: 'dark' });
  const light = generateFlappySvg(data, { theme: 'light' });

  const extractClasses = (svg) => {
    const classes = new Set();
    for (const m of svg.matchAll(/class="([^"]+)"/g)) {
      for (const c of m[1].split(/\s+/)) classes.add(c);
    }
    return classes;
  };

  const darkClasses = extractClasses(dark);
  const lightClasses = extractClasses(light);

  for (const cls of darkClasses) {
    assert.ok(!lightClasses.has(cls), `class "${cls}" appears in both dark and light SVGs`);
  }
});

// ---- Short column rendering tests ----

test('short range (8 columns) still produces a valid SVG with bird', () => {
  const data = Array.from({ length: 8 }, (_, i) => Array(7).fill(i % 5));
  const svg = generateFlappySvg(data, {
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  assert.match(svg, /^<svg xmlns/);
  assert.match(svg, /fill="#f5a623"/); // bird body
  assert.match(svg, /width="109"/);
});

test('single column still produces a valid SVG', () => {
  const svg = generateFlappySvg([[0, 1, 2, 3, 4, 0, 1]], {
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  assert.match(svg, /^<svg xmlns/);
  assert.match(svg, /width="11"/);
});

// ===========================================================================
// Default output byte-identical test
// ===========================================================================

test('default output is byte-identical with no options vs empty colors', () => {
  const data = Array.from({ length: 20 }, () => [0, 1, 2, 3, 4, 0, 1]);
  const baseline = generateFlappySvg(data, { seed: 42 });
  const withNoColors = generateFlappySvg(data, { seed: 42, colors: undefined });
  const withNullColors = generateFlappySvg(data, { seed: 42, colors: null });
  assert.equal(baseline, withNoColors);
  assert.equal(baseline, withNullColors);
});

// ===========================================================================
// parseDate tests
// ===========================================================================

test('parseDate: valid date', () => {
  const d = parseDate('2025-03-15');
  assert.ok(d instanceof Date);
  assert.equal(d.getUTCFullYear(), 2025);
  assert.equal(d.getUTCMonth(), 2);
  assert.equal(d.getUTCDate(), 15);
});

test('parseDate: invalid format', () => {
  assert.equal(parseDate('2025/03/15'), null);
  assert.equal(parseDate('03-15-2025'), null);
  assert.equal(parseDate('2025-3-15'), null);
  assert.equal(parseDate('not-a-date'), null);
  assert.equal(parseDate(''), null);
  assert.equal(parseDate(null), null);
  assert.equal(parseDate(42), null);
});

test('parseDate: impossible calendar date', () => {
  assert.equal(parseDate('2025-02-30'), null);
  assert.equal(parseDate('2025-04-31'), null);
  assert.equal(parseDate('2025-13-01'), null);
  assert.equal(parseDate('2025-00-01'), null);
  assert.equal(parseDate('2025-01-00'), null);
});

test('parseDate: leap year handling', () => {
  assert.ok(parseDate('2024-02-29') instanceof Date);
  assert.equal(parseDate('2025-02-29'), null);
});

// ===========================================================================
// resolveRange tests
// ===========================================================================

test('resolveRange: no options returns all nulls', () => {
  const r = resolveRange({});
  assert.equal(r.from, null);
  assert.equal(r.to, null);
  assert.equal(r.weeks, null);
});

test('resolveRange: --year returns Jan 1 to Dec 31', () => {
  const r = resolveRange({ year: '2024' });
  assert.equal(r.from.getUTCFullYear(), 2024);
  assert.equal(r.from.getUTCMonth(), 0);
  assert.equal(r.from.getUTCDate(), 1);
  assert.equal(r.to.getUTCFullYear(), 2024);
  assert.equal(r.to.getUTCMonth(), 11);
  assert.equal(r.to.getUTCDate(), 31);
  assert.equal(r.weeks, null);
});

test('resolveRange: --year rejects before 2005', () => {
  assert.throws(() => resolveRange({ year: '2004' }), /2005 or later/);
  assert.throws(() => resolveRange({ year: '1999' }), /2005 or later/);
});

test('resolveRange: --year rejects future years', () => {
  const futureYear = String(new Date().getUTCFullYear() + 1);
  assert.throws(() => resolveRange({ year: futureYear }), /cannot be in the future/);
});

test('resolveRange: --year rejects non-numeric', () => {
  assert.throws(() => resolveRange({ year: 'abc' }), /four-digit year/);
  assert.throws(() => resolveRange({ year: '20.5' }), /four-digit year/);
});

test('resolveRange: --from and --to custom range', () => {
  const r = resolveRange({ from: '2025-03-01', to: '2025-08-31' });
  assert.equal(r.from.getUTCFullYear(), 2025);
  assert.equal(r.from.getUTCMonth(), 2);
  assert.equal(r.from.getUTCDate(), 1);
  assert.equal(r.to.getUTCFullYear(), 2025);
  assert.equal(r.to.getUTCMonth(), 7);
  assert.equal(r.to.getUTCDate(), 31);
});

test('resolveRange: --from only fills --to as from+1yr capped at today', () => {
  const r = resolveRange({ from: '2020-01-01' });
  assert.equal(r.from.getUTCFullYear(), 2020);
  assert.equal(r.to.getUTCFullYear(), 2021);
  assert.equal(r.to.getUTCMonth(), 0);
  assert.equal(r.to.getUTCDate(), 1);
});

test('resolveRange: --to only fills --from as to-1yr', () => {
  const r = resolveRange({ to: '2025-06-15' });
  assert.equal(r.from.getUTCFullYear(), 2024);
  assert.equal(r.from.getUTCMonth(), 5);
  assert.equal(r.from.getUTCDate(), 15);
  assert.equal(r.to.getUTCFullYear(), 2025);
  assert.equal(r.to.getUTCMonth(), 5);
  assert.equal(r.to.getUTCDate(), 15);
});

test('resolveRange: --from after --to is rejected', () => {
  assert.throws(
    () => resolveRange({ from: '2025-09-01', to: '2025-03-01' }),
    /is after/
  );
});

test('resolveRange: range over 1 year is rejected', () => {
  assert.throws(
    () => resolveRange({ from: '2023-01-01', to: '2024-06-01' }),
    /longer than 1 year/
  );
  assert.throws(
    () => resolveRange({ from: '2024-01-01', to: '2025-01-03' }),
    /longer than 1 year/
  );
});

test('resolveRange: invalid --from date', () => {
  assert.throws(
    () => resolveRange({ from: '2025-13-01' }),
    /Invalid --from date/
  );
});

test('resolveRange: invalid --to date', () => {
  assert.throws(
    () => resolveRange({ to: 'bad-date' }),
    /Invalid --to date/
  );
});

test('resolveRange: --weeks valid range', () => {
  const r = resolveRange({ weeks: '26' });
  assert.equal(r.weeks, 26);
  assert.equal(r.from, null);
  assert.equal(r.to, null);
});

test('resolveRange: --weeks out of range (0)', () => {
  assert.throws(() => resolveRange({ weeks: '0' }), /between 1 and 53/);
});

test('resolveRange: --weeks out of range (54)', () => {
  assert.throws(() => resolveRange({ weeks: '54' }), /between 1 and 53/);
});

test('resolveRange: --weeks non-integer', () => {
  assert.throws(() => resolveRange({ weeks: '3.5' }), /between 1 and 53/);
});

test('resolveRange: --weeks non-numeric', () => {
  assert.throws(() => resolveRange({ weeks: 'abc' }), /between 1 and 53/);
});

// ---- Mutual exclusion tests ----

test('resolveRange: --year and --weeks are mutually exclusive', () => {
  assert.throws(
    () => resolveRange({ year: '2024', weeks: '10' }),
    /mutually exclusive/
  );
});

test('resolveRange: --year and --from are mutually exclusive', () => {
  assert.throws(
    () => resolveRange({ year: '2024', from: '2024-01-01' }),
    /mutually exclusive/
  );
});

test('resolveRange: --from/--to and --weeks are mutually exclusive', () => {
  assert.throws(
    () => resolveRange({ from: '2024-01-01', to: '2024-06-01', weeks: '10' }),
    /mutually exclusive/
  );
});

test('resolveRange: all three are mutually exclusive', () => {
  assert.throws(
    () => resolveRange({ year: '2024', from: '2024-01-01', weeks: '10' }),
    /mutually exclusive/
  );
});

// ---- toISORangeStrings tests ----

test('toISORangeStrings: formats correctly', () => {
  const from = new Date(Date.UTC(2025, 0, 1));
  const to = new Date(Date.UTC(2025, 11, 31));
  const result = toISORangeStrings(from, to);
  assert.equal(result.from, '2025-01-01T00:00:00Z');
  assert.equal(result.to, '2025-12-31T23:59:59Z');
});

test('toISORangeStrings: pads single-digit months and days', () => {
  const from = new Date(Date.UTC(2025, 2, 5));
  const to = new Date(Date.UTC(2025, 8, 9));
  const result = toISORangeStrings(from, to);
  assert.equal(result.from, '2025-03-05T00:00:00Z');
  assert.equal(result.to, '2025-09-09T23:59:59Z');
});

// ---- trimWeeks tests ----

test('trimWeeks: trims to last N columns', () => {
  const cols = Array.from({ length: 52 }, (_, i) => [i]);
  const result = trimWeeks(cols, 8);
  assert.equal(result.length, 8);
  assert.deepEqual(result[0], [44]);
  assert.deepEqual(result[7], [51]);
});

test('trimWeeks: returns all columns when N >= length', () => {
  const cols = Array.from({ length: 10 }, (_, i) => [i]);
  const result = trimWeeks(cols, 53);
  assert.equal(result.length, 10);
});

test('trimWeeks: returns all columns when N is null', () => {
  const cols = Array.from({ length: 10 }, (_, i) => [i]);
  const result = trimWeeks(cols, null);
  assert.equal(result.length, 10);
});

test('trimWeeks: N=1 returns last column', () => {
  const cols = [[1], [2], [3]];
  const result = trimWeeks(cols, 1);
  assert.equal(result.length, 1);
  assert.deepEqual(result[0], [3]);
});

// ===========================================================================
// Color validation tests
// ===========================================================================

test('validateColor: valid #rrggbb', () => {
  assert.equal(validateColor('#ff6600', 'test'), '#ff6600');
  assert.equal(validateColor('#FF6600', 'test'), '#ff6600');
  assert.equal(validateColor('#000000', 'test'), '#000000');
  assert.equal(validateColor('#FFFFFF', 'test'), '#ffffff');
});

test('validateColor: valid #rgb expands to #rrggbb', () => {
  assert.equal(validateColor('#f60', 'test'), '#ff6600');
  assert.equal(validateColor('#FFF', 'test'), '#ffffff');
  assert.equal(validateColor('#000', 'test'), '#000000');
  assert.equal(validateColor('#abc', 'test'), '#aabbcc');
});

test('validateColor: transparent only when allowed', () => {
  assert.equal(
    validateColor('transparent', 'bg', { allowTransparent: true }),
    'transparent'
  );
  assert.throws(
    () => validateColor('transparent', 'bird-color'),
    /Invalid color/
  );
});

test('validateColor: rejects named colors', () => {
  assert.throws(() => validateColor('red', 'test'), /Invalid color/);
  assert.throws(() => validateColor('blue', 'test'), /Invalid color/);
  assert.throws(() => validateColor('rebeccapurple', 'test'), /Invalid color/);
});

test('validateColor: rejects injection attempts', () => {
  // XSS-style attribute injection
  assert.throws(
    () => validateColor('red" onload="x', 'test'),
    /Invalid color/
  );
  // CSS breakout
  assert.throws(
    () => validateColor('#fff;}</style>', 'test'),
    /Invalid color/
  );
  // url() injection
  assert.throws(
    () => validateColor('url(x)', 'test'),
    /Invalid color/
  );
  // Angle brackets
  assert.throws(
    () => validateColor('<script>alert(1)</script>', 'test'),
    /Invalid color/
  );
  // Quotes
  assert.throws(
    () => validateColor('"#ff0000"', 'test'),
    /Invalid color/
  );
  // Too many hex digits
  assert.throws(
    () => validateColor('#ff660011', 'test'),
    /Invalid color/
  );
  // Not enough hex digits
  assert.throws(
    () => validateColor('#ff', 'test'),
    /Invalid color/
  );
  // Hash only
  assert.throws(
    () => validateColor('#', 'test'),
    /Invalid color/
  );
  // Empty string
  assert.throws(
    () => validateColor('', 'test'),
    /Invalid color/
  );
});

test('validateLevelColors: valid 5 colors', () => {
  const result = validateLevelColors('#ebedf0,#9be9a8,#40c463,#30a14e,#216e39', 'levels');
  assert.equal(result.length, 5);
  assert.equal(result[0], '#ebedf0');
  assert.equal(result[4], '#216e39');
});

test('validateLevelColors: array of 5 colors', () => {
  const result = validateLevelColors(['#000', '#111', '#222', '#333', '#444'], 'levels');
  assert.equal(result.length, 5);
  assert.equal(result[0], '#000000');
});

test('validateLevelColors: rejects wrong count', () => {
  assert.throws(
    () => validateLevelColors('#ebedf0,#9be9a8,#40c463', 'levels'),
    /exactly 5 colors/
  );
  assert.throws(
    () => validateLevelColors(['#000'], 'levels'),
    /exactly 5 colors/
  );
});

// ===========================================================================
// Shade derivation tests
// ===========================================================================

test('deriveBirdColors: derives palette from body color', () => {
  const baseTheme = {
    birdEye: '#1a1a1a',
    birdGlint: '#ffffff',
  };
  const result = deriveBirdColors('#ff6600', baseTheme);

  assert.equal(result.birdBody, '#ff6600');
  // Tail/wing should be darker
  assert.notEqual(result.birdTail, '#ff6600');
  assert.equal(result.birdTail, result.birdWing);
  // Belly should be lighter
  assert.notEqual(result.birdBelly, '#ff6600');
  // Eye and glint stay unchanged
  assert.equal(result.birdEye, '#1a1a1a');
  assert.equal(result.birdGlint, '#ffffff');
  // All values are valid hex
  for (const v of Object.values(result)) {
    assert.match(v, /^#[0-9a-f]{6}$/);
  }
});

test('deriveBirdColors: works with #rgb shorthand', () => {
  const baseTheme = { birdEye: '#1a1a1a', birdGlint: '#ffffff' };
  const result = deriveBirdColors('#f60', baseTheme);
  assert.equal(result.birdBody, '#ff6600');
});

// ===========================================================================
// Override merge tests
// ===========================================================================

test('mergeColorOverrides: no overrides returns copy of base', () => {
  const base = {
    background: '#15181d',
    levels: ['#1c2127', '#063424', '#0b472a', '#176c34', '#04c449'],
    pipe: '#3ddc6b',
    birdBody: '#f5a623',
    birdTail: '#c9790a',
    birdWing: '#c9790a',
    birdBelly: '#ffe0a3',
    birdBeak: '#e8521d',
    birdEye: '#1a1a1a',
    birdGlint: '#ffffff',
  };
  const result = mergeColorOverrides(base, null);
  assert.deepEqual(result, base);
  assert.notEqual(result, base); // different object
});

test('mergeColorOverrides: pipe override', () => {
  const base = { pipe: '#3ddc6b', birdEye: '#1a1a1a', birdGlint: '#fff' };
  const result = mergeColorOverrides(base, { pipe: '#ff0000' });
  assert.equal(result.pipe, '#ff0000');
});

test('mergeColorOverrides: bird override derives full palette', () => {
  const base = {
    birdBody: '#f5a623',
    birdTail: '#c9790a',
    birdWing: '#c9790a',
    birdBelly: '#ffe0a3',
    birdBeak: '#e8521d',
    birdEye: '#1a1a1a',
    birdGlint: '#ffffff',
  };
  const result = mergeColorOverrides(base, { bird: '#0000ff' });
  assert.equal(result.birdBody, '#0000ff');
  assert.notEqual(result.birdTail, base.birdTail);
  assert.equal(result.birdEye, '#1a1a1a'); // unchanged
});

test('mergeColorOverrides: background transparent', () => {
  const base = { background: '#15181d' };
  const result = mergeColorOverrides(base, { background: 'transparent' });
  assert.equal(result.background, 'transparent');
});

test('mergeColorOverrides: levels override', () => {
  const base = { levels: ['#000', '#111', '#222', '#333', '#444'] };
  const newLevels = ['#aaa', '#bbb', '#ccc', '#ddd', '#eee'];
  const result = mergeColorOverrides(base, { levels: newLevels });
  assert.deepEqual(result.levels, newLevels.map(c => validateColor(c, 'test')));
});

// ===========================================================================
// SVG color override integration tests
// ===========================================================================

test('generateFlappySvg with bird color override', () => {
  const data = Array.from({ length: 10 }, () => [0, 1, 2, 3, 4, 0, 1]);
  const svg = generateFlappySvg(data, {
    theme: 'dark',
    colors: { bird: '#0000ff' },
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  assert.match(svg, /fill="#0000ff"/); // bird body
  assert.doesNotMatch(svg, /fill="#f5a623"/); // old bird body should be gone
});

test('generateFlappySvg with pipe color override', () => {
  const data = Array.from({ length: 10 }, () => [0, 1, 2, 3, 4, 0, 1]);
  const svg = generateFlappySvg(data, {
    theme: 'dark',
    colors: { pipe: '#ff0000' },
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  assert.match(svg, /fill="#ff0000"/);
  assert.doesNotMatch(svg, /stroke="#3ddc6b"/);
});

test('generateFlappySvg with transparent background', () => {
  const data = [[0, 1, 2, 3, 4, 0, 1]];
  const svg = generateFlappySvg(data, {
    theme: 'dark',
    colors: { background: 'transparent' },
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  // Should NOT have a background rect
  assert.doesNotMatch(svg, /<rect width="11" height="95"[^/]*fill/);
});

test('generateFlappySvg with color overrides in auto mode', () => {
  const data = Array.from({ length: 10 }, () => [0, 1, 2, 3, 4, 0, 1]);
  const svg = generateFlappySvg(data, {
    theme: 'auto',
    colors: { bird: '#0000ff', pipe: '#ff0000' },
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  // Should still have auto-mode structure
  assert.match(svg, /prefers-color-scheme:\s*light/);
  assert.match(svg, /<style>/);
  // Custom colors should appear in the CSS vars
  assert.match(svg, /#0000ff/);
  assert.match(svg, /#ff0000/);
});

test('generateFlappySvg both themes with color override have the override', () => {
  const data = Array.from({ length: 10 }, () => [0, 1, 2, 3, 4, 0, 1]);
  const darkSvg = generateFlappySvg(data, {
    theme: 'dark',
    colors: { bird: '#00ff00' },
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  const lightSvg = generateFlappySvg(data, {
    theme: 'light',
    colors: { bird: '#00ff00' },
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  assert.match(darkSvg, /fill="#00ff00"/);
  assert.match(lightSvg, /fill="#00ff00"/);
});

// ===========================================================================
// CLI parsing tests (updated for new parseCli + resolveOptions API)
// ===========================================================================

test('parseCli+resolveOptions: --year flag is parsed', async () => {
  const { parseCli, resolveOptions } = await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'test-token';
  try {
    const raw = parseCli(['octocat', '--year', '2024']);
    const cli = resolveOptions(raw.values, raw.positionals, {});
    assert.equal(cli.rangeFrom.getUTCFullYear(), 2024);
    assert.equal(cli.rangeTo.getUTCFullYear(), 2024);
    assert.equal(cli.weeks, null);
  } finally {
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('parseCli+resolveOptions: --weeks flag is parsed', async () => {
  const { parseCli, resolveOptions } = await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'test-token';
  try {
    const raw = parseCli(['octocat', '--weeks', '8']);
    const cli = resolveOptions(raw.values, raw.positionals, {});
    assert.equal(cli.weeks, 8);
    assert.equal(cli.rangeFrom, null);
    assert.equal(cli.rangeTo, null);
  } finally {
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('parseCli+resolveOptions: --from and --to flags are parsed', async () => {
  const { parseCli, resolveOptions } = await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'test-token';
  try {
    const raw = parseCli(['octocat', '--from', '2025-03-01', '--to', '2025-08-31']);
    const cli = resolveOptions(raw.values, raw.positionals, {});
    assert.equal(cli.rangeFrom.getUTCFullYear(), 2025);
    assert.equal(cli.rangeFrom.getUTCMonth(), 2);
    assert.equal(cli.rangeTo.getUTCMonth(), 7);
  } finally {
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('parseCli+resolveOptions: env fallbacks FLAPY_YEAR and FLAPY_WEEKS', async () => {
  const { parseCli, resolveOptions } = await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  const origYear = process.env.FLAPY_YEAR;
  const origWeeks = process.env.FLAPY_WEEKS;
  process.env.GH_TOKEN = 'test-token';

  // FLAPY_YEAR
  process.env.FLAPY_YEAR = '2023';
  delete process.env.FLAPY_WEEKS;
  try {
    const raw = parseCli(['octocat']);
    const cli = resolveOptions(raw.values, raw.positionals, {});
    assert.equal(cli.rangeFrom.getUTCFullYear(), 2023);
  } finally {
    if (origYear === undefined) delete process.env.FLAPY_YEAR;
    else process.env.FLAPY_YEAR = origYear;
  }

  // FLAPY_WEEKS
  delete process.env.FLAPY_YEAR;
  process.env.FLAPY_WEEKS = '10';
  try {
    const raw2 = parseCli(['octocat']);
    const cli2 = resolveOptions(raw2.values, raw2.positionals, {});
    assert.equal(cli2.weeks, 10);
  } finally {
    if (origWeeks === undefined) delete process.env.FLAPY_WEEKS;
    else process.env.FLAPY_WEEKS = origWeeks;
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('parseCli+resolveOptions: CLI flags override env fallbacks', async () => {
  const { parseCli, resolveOptions } = await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  const origYear = process.env.FLAPY_YEAR;
  process.env.GH_TOKEN = 'test-token';
  process.env.FLAPY_YEAR = '2020';
  try {
    const raw = parseCli(['octocat', '--year', '2024']);
    const cli = resolveOptions(raw.values, raw.positionals, {});
    assert.equal(cli.rangeFrom.getUTCFullYear(), 2024);
  } finally {
    if (origYear === undefined) delete process.env.FLAPY_YEAR;
    else process.env.FLAPY_YEAR = origYear;
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('parseCli+resolveOptions: --bird-color flag is parsed', async () => {
  const { parseCli, resolveOptions } = await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'test-token';
  try {
    const raw = parseCli(['octocat', '--bird-color', '#ff6600']);
    const cli = resolveOptions(raw.values, raw.positionals, {});
    assert.deepEqual(cli.cliColors, { bird: '#ff6600' });
  } finally {
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('parseCli+resolveOptions: --bg transparent is parsed', async () => {
  const { parseCli, resolveOptions } = await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'test-token';
  try {
    const raw = parseCli(['octocat', '--bg', 'transparent']);
    const cli = resolveOptions(raw.values, raw.positionals, {});
    assert.equal(cli.cliColors.background, 'transparent');
  } finally {
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('parseCli+resolveOptions: --pipe-color flag is parsed', async () => {
  const { parseCli, resolveOptions } = await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'test-token';
  try {
    const raw = parseCli(['octocat', '--pipe-color', '#abc']);
    const cli = resolveOptions(raw.values, raw.positionals, {});
    assert.equal(cli.cliColors.pipe, '#aabbcc');
  } finally {
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

// ===========================================================================
// Config file tests
// ===========================================================================

test('loadConfig: returns empty object when no config file exists', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flapy-test-'));
  try {
    const config = await loadConfig(undefined, dir);
    assert.deepEqual(config, {});
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('loadConfig: explicit missing file throws', async () => {
  await assert.rejects(
    () => loadConfig('/nonexistent/path/flapy.config.json', os.tmpdir()),
    /Config file not found/
  );
});

test('loadConfig: invalid JSON throws with file path', async () => {
  await withTempConfig('{ bad json }', async (file) => {
    await assert.rejects(
      () => loadConfig(file, os.tmpdir()),
      /Invalid JSON.*flapy\.config\.json/
    );
  });
});

test('loadConfig: valid config is parsed correctly', async () => {
  const configData = {
    username: 'testuser',
    theme: 'light',
    duration: 10,
    allThemes: true,
    colors: {
      bird: '#ff6600',
      pipe: '#8250df',
    },
  };
  await withTempConfig(configData, async (file) => {
    const config = await loadConfig(file, os.tmpdir());
    assert.equal(config.username, 'testuser');
    assert.equal(config.theme, 'light');
    assert.equal(config.duration, 10);
    assert.equal(config.allThemes, true);
    assert.equal(config.colors.bird, '#ff6600');
    assert.equal(config.colors.pipe, '#8250df');
  });
});

test('loadConfig: unknown keys warn but do not crash', async () => {
  const configData = {
    unknownKey: 'value',
    anotherUnknown: 42,
    theme: 'dark',
  };
  await withTempConfig(configData, async (file) => {
    // Capture console.warn
    const warnings = [];
    const origWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(' '));
    try {
      const config = await loadConfig(file, os.tmpdir());
      assert.equal(config.theme, 'dark');
      assert.ok(warnings.some((w) => w.includes('unknownKey')));
      assert.ok(warnings.some((w) => w.includes('anotherUnknown')));
    } finally {
      console.warn = origWarn;
    }
  });
});

test('loadConfig: invalid theme in config throws', async () => {
  await withTempConfig({ theme: 'neon' }, async (file) => {
    await assert.rejects(
      () => loadConfig(file, os.tmpdir()),
      /Invalid "theme"/
    );
  });
});

test('loadConfig: per-theme colors are parsed', async () => {
  const configData = {
    colors: {
      dark: { bird: '#ff0000', pipe: '#00ff00' },
      light: { bird: '#0000ff', background: '#ffffff' },
    },
  };
  await withTempConfig(configData, async (file) => {
    const config = await loadConfig(file, os.tmpdir());
    assert.equal(config.colors.dark.bird, '#ff0000');
    assert.equal(config.colors.dark.pipe, '#00ff00');
    assert.equal(config.colors.light.bird, '#0000ff');
    assert.equal(config.colors.light.background, '#ffffff');
  });
});

test('loadConfig: rejects injection in config colors', async () => {
  await withTempConfig({ colors: { bird: 'url(x)' } }, async (file) => {
    await assert.rejects(
      () => loadConfig(file, os.tmpdir()),
      /Invalid color/
    );
  });
});

// ===========================================================================
// resolveColorsForTheme tests
// ===========================================================================

test('resolveColorsForTheme: flat colors returned for any theme', () => {
  const colors = { bird: '#ff0000', pipe: '#00ff00' };
  const dark = resolveColorsForTheme(colors, 'dark');
  assert.equal(dark.bird, '#ff0000');
  assert.equal(dark.pipe, '#00ff00');
});

test('resolveColorsForTheme: per-theme overrides win over flat', () => {
  const colors = {
    bird: '#ff0000',  // flat
    dark: { bird: '#0000ff' },  // per-theme
  };
  const dark = resolveColorsForTheme(colors, 'dark');
  assert.equal(dark.bird, '#0000ff'); // per-theme wins
  const light = resolveColorsForTheme(colors, 'light');
  assert.equal(light.bird, '#ff0000'); // flat (no light override)
});

test('resolveColorsForTheme: returns undefined when no overrides', () => {
  assert.equal(resolveColorsForTheme(null, 'dark'), undefined);
  assert.equal(resolveColorsForTheme({}, 'dark'), undefined);
});

// ===========================================================================
// Config precedence tests
// ===========================================================================

test('config precedence: CLI flag beats env beats config', async () => {
  const { parseCli, resolveOptions } = await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  const origTheme = process.env.FLAPY_THEME;
  process.env.GH_TOKEN = 'test-token';

  const config = { theme: 'auto', duration: 20 };

  // Env overrides config
  process.env.FLAPY_THEME = 'light';
  try {
    const raw = parseCli(['octocat']);
    const cli = resolveOptions(raw.values, raw.positionals, config);
    assert.equal(cli.theme, 'light'); // env wins over config
    assert.equal(cli.duration, 20); // config duration used (no CLI or env for duration)
  } finally {
    delete process.env.FLAPY_THEME;
  }

  // CLI overrides env and config
  process.env.FLAPY_THEME = 'light';
  try {
    const raw2 = parseCli(['octocat', '--theme', 'dark', '--duration', '5']);
    const cli2 = resolveOptions(raw2.values, raw2.positionals, config);
    assert.equal(cli2.theme, 'dark'); // CLI wins
    assert.equal(cli2.duration, 5); // CLI wins
  } finally {
    if (origTheme === undefined) delete process.env.FLAPY_THEME;
    else process.env.FLAPY_THEME = origTheme;
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('config precedence: config username used when no CLI or env', async () => {
  const { parseCli, resolveOptions } = await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  const origUsername = process.env.FLAPY_USERNAME;
  process.env.GH_TOKEN = 'test-token';
  delete process.env.FLAPY_USERNAME;
  try {
    const raw = parseCli([]);
    const cli = resolveOptions(raw.values, raw.positionals, { username: 'configuser' });
    assert.equal(cli.username, 'configuser');
  } finally {
    if (origUsername === undefined) delete process.env.FLAPY_USERNAME;
    else process.env.FLAPY_USERNAME = origUsername;
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('config precedence: CLI colors override config colors', async () => {
  const { buildColorsForTheme } = await import('../generate.mjs');

  const cliColors = { bird: '#ff0000' };
  const configColors = { bird: '#0000ff', pipe: '#00ff00' };
  const result = buildColorsForTheme(cliColors, configColors, 'dark');

  assert.equal(result.bird, '#ff0000'); // CLI wins
  assert.equal(result.pipe, '#00ff00'); // config stays (no CLI override)
});

// ===========================================================================
// Mocked fetch tests
// ===========================================================================

test('mocked fetch: default run sends no from/to variables', async () => {
  let capturedBody = null;
  const mockFetch = async (url, opts) => {
    capturedBody = JSON.parse(opts.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          user: {
            contributionsCollection: {
              contributionCalendar: {
                weeks: Array.from({ length: 52 }, () => ({
                  contributionDays: Array.from({ length: 7 }, (_, i) => ({
                    contributionLevel: 'FIRST_QUARTILE',
                    weekday: i,
                  })),
                })),
              },
            },
          },
        },
      }),
    };
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;
  try {
    const { fetchContributions } = await import('../generate.mjs');
    await fetchContributions('octocat', 'fake-token', null, null);
    assert.ok(capturedBody);
    assert.equal(capturedBody.variables.login, 'octocat');
    assert.equal(capturedBody.variables.from, undefined);
    assert.equal(capturedBody.variables.to, undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('mocked fetch: --year sends correct from/to variables', async () => {
  let capturedBody = null;
  const mockFetch = async (url, opts) => {
    capturedBody = JSON.parse(opts.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          user: {
            contributionsCollection: {
              contributionCalendar: {
                weeks: Array.from({ length: 52 }, () => ({
                  contributionDays: Array.from({ length: 7 }, (_, i) => ({
                    contributionLevel: 'NONE',
                    weekday: i,
                  })),
                })),
              },
            },
          },
        },
      }),
    };
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;
  try {
    const { fetchContributions } = await import('../generate.mjs');
    const fromDate = new Date(Date.UTC(2024, 0, 1));
    const toDate = new Date(Date.UTC(2024, 11, 31));
    await fetchContributions('octocat', 'fake-token', fromDate, toDate);
    assert.ok(capturedBody);
    assert.equal(capturedBody.variables.from, '2024-01-01T00:00:00Z');
    assert.equal(capturedBody.variables.to, '2024-12-31T23:59:59Z');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('mocked fetch: --from/--to sends correct from/to variables', async () => {
  let capturedBody = null;
  const mockFetch = async (url, opts) => {
    capturedBody = JSON.parse(opts.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          user: {
            contributionsCollection: {
              contributionCalendar: {
                weeks: Array.from({ length: 26 }, () => ({
                  contributionDays: Array.from({ length: 7 }, (_, i) => ({
                    contributionLevel: 'SECOND_QUARTILE',
                    weekday: i,
                  })),
                })),
              },
            },
          },
        },
      }),
    };
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;
  try {
    const { fetchContributions } = await import('../generate.mjs');
    const fromDate = new Date(Date.UTC(2025, 2, 1));
    const toDate = new Date(Date.UTC(2025, 7, 31));
    await fetchContributions('octocat', 'fake-token', fromDate, toDate);
    assert.ok(capturedBody);
    assert.equal(capturedBody.variables.from, '2025-03-01T00:00:00Z');
    assert.equal(capturedBody.variables.to, '2025-08-31T23:59:59Z');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('mocked fetch: --weeks 8 trims columns after fetching', async () => {
  const { convertWeeksToColumns } = await import('../generate.mjs');

  const weeks = Array.from({ length: 52 }, () => ({
    contributionDays: Array.from({ length: 7 }, (_, di) => ({
      contributionLevel: 'FIRST_QUARTILE',
      weekday: di,
    })),
  }));

  const columns = convertWeeksToColumns(weeks);
  assert.equal(columns.length, 52);

  const trimmed = trimWeeks(columns, 8);
  assert.equal(trimmed.length, 8);

  const svg = generateFlappySvg(trimmed, {
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  assert.match(svg, /^<svg xmlns/);
  assert.match(svg, /width="109"/);
});

test('generateFlappySvg with transparent background in auto mode omits rect', () => {
  const data = [[0, 1, 2, 3, 4, 0, 1]];
  const svg = generateFlappySvg(data, {
    theme: 'auto',
    colors: { background: 'transparent' },
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  // Should NOT have a background rect
  assert.doesNotMatch(svg, /<rect width="11" height="95"[^/]*class="flapy-auto-bg"/);
});

test('generateFlappySvg with transparent background in light theme omits rect', () => {
  const data = [[0, 1, 2, 3, 4, 0, 1]];
  const svg = generateFlappySvg(data, {
    theme: 'light',
    colors: { background: 'transparent' },
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  assert.doesNotMatch(svg, /<rect width="11" height="95"[^/]*fill/);
});

// ===========================================================================
// Mocked run tests: default, colors, config, invalid cases
// ===========================================================================

const MOCK_GRAPHQL_RESPONSE = {
  data: {
    user: {
      contributionsCollection: {
        contributionCalendar: {
          weeks: Array.from({ length: 52 }, () => ({
            contributionDays: Array.from({ length: 7 }, (_, i) => ({
              contributionLevel: 'FIRST_QUARTILE',
              weekday: i,
            })),
          })),
        },
      },
    },
  },
};

test('mocked run: default output matches generateFlappySvg', async () => {
  const { fetchContributions, convertWeeksToColumns } = await import('../generate.mjs');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => MOCK_GRAPHQL_RESPONSE,
  });
  try {
    const rawWeeks = await fetchContributions('octocat', 'fake-token', null, null);
    const cols = convertWeeksToColumns(rawWeeks);
    const svg = generateFlappySvg(cols, { duration: 14, theme: 'dark' });
    assert.match(svg, /^<svg xmlns/);
    assert.match(svg, /stop-color="#070b24"/);
    assert.match(svg, /fill="#f5a623"/); // default bird
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('mocked run: with --bird-color', async () => {
  const { fetchContributions, convertWeeksToColumns, parseCli, resolveOptions, buildColorsForTheme } =
    await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'fake-token';
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => MOCK_GRAPHQL_RESPONSE,
  });
  try {
    const raw = parseCli(['octocat', '--bird-color', '#ff5500']);
    const opts = resolveOptions(raw.values, raw.positionals, {});
    const colors = buildColorsForTheme(opts.cliColors, opts.configColors, opts.theme);
    const rawWeeks = await fetchContributions(opts.username, opts.token, opts.rangeFrom, opts.rangeTo);
    const cols = convertWeeksToColumns(rawWeeks);
    const svg = generateFlappySvg(cols, { duration: opts.duration, theme: opts.theme, colors });
    assert.match(svg, /fill="#ff5500"/); // overridden bird
  } finally {
    globalThis.fetch = originalFetch;
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('mocked run: with --pipe-color', async () => {
  const { fetchContributions, convertWeeksToColumns, parseCli, resolveOptions, buildColorsForTheme } =
    await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'fake-token';
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => MOCK_GRAPHQL_RESPONSE,
  });
  try {
    const raw = parseCli(['octocat', '--pipe-color', '#e91e63']);
    const opts = resolveOptions(raw.values, raw.positionals, {});
    const colors = buildColorsForTheme(opts.cliColors, opts.configColors, opts.theme);
    const rawWeeks = await fetchContributions(opts.username, opts.token, opts.rangeFrom, opts.rangeTo);
    const cols = convertWeeksToColumns(rawWeeks);
    const svg = generateFlappySvg(cols, { duration: opts.duration, theme: opts.theme, colors });
    assert.match(svg, /fill="#e91e63"/);
  } finally {
    globalThis.fetch = originalFetch;
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('mocked run: with --bg transparent', async () => {
  const { fetchContributions, convertWeeksToColumns, parseCli, resolveOptions, buildColorsForTheme } =
    await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'fake-token';
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => MOCK_GRAPHQL_RESPONSE,
  });
  try {
    const raw = parseCli(['octocat', '--bg', 'transparent']);
    const opts = resolveOptions(raw.values, raw.positionals, {});
    const colors = buildColorsForTheme(opts.cliColors, opts.configColors, opts.theme);
    const rawWeeks = await fetchContributions(opts.username, opts.token, opts.rangeFrom, opts.rangeTo);
    const cols = convertWeeksToColumns(rawWeeks);
    const svg = generateFlappySvg(cols, { duration: opts.duration, theme: opts.theme, colors });
    assert.doesNotMatch(svg, /<rect width="725" height="95" fill=/);
  } finally {
    globalThis.fetch = originalFetch;
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('mocked run: with config file', async () => {
  const { fetchContributions, convertWeeksToColumns, resolveOptions, buildColorsForTheme } =
    await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'fake-token';
  const configData = {
    username: 'config-user',
    duration: 8,
    theme: 'dark',
    colors: {
      bird: '#00bcd4',
      pipe: '#ff9800',
    },
  };
  try {
    await withTempConfig(configData, async (file, dir) => {
      const config = await loadConfig(file, dir);
      const opts = resolveOptions({}, [], config);
      assert.equal(opts.username, 'config-user');
      assert.equal(opts.duration, 8);
      const colors = buildColorsForTheme(opts.cliColors, opts.configColors, opts.theme);
      assert.equal(colors.bird, '#00bcd4');
      assert.equal(colors.pipe, '#ff9800');

      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => MOCK_GRAPHQL_RESPONSE,
      });
      try {
        const rawWeeks = await fetchContributions(opts.username, opts.token, opts.rangeFrom, opts.rangeTo);
        const cols = convertWeeksToColumns(rawWeeks);
        const svg = generateFlappySvg(cols, { duration: opts.duration, theme: opts.theme, colors });
        assert.match(svg, /fill="#00bcd4"/);
        assert.match(svg, /fill="#ff9800"/);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  } finally {
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('mocked run: invalid cases throw clear errors', async () => {
  const { parseCli, resolveOptions } = await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'fake-token';

  try {
    // Invalid color on CLI
    assert.throws(
      () => {
        const raw = parseCli(['octocat', '--bird-color', 'not-a-color']);
        resolveOptions(raw.values, raw.positionals, {});
      },
      /Invalid color.*bird-color/
    );

    // Invalid bg color (e.g. named color)
    assert.throws(
      () => {
        const raw = parseCli(['octocat', '--bg', 'white']);
        resolveOptions(raw.values, raw.positionals, {});
      },
      /Invalid color.*bg/
    );

    // Invalid level-colors count
    assert.throws(
      () => {
        const raw = parseCli(['octocat', '--level-colors', '#111,#222,#333']);
        resolveOptions(raw.values, raw.positionals, {});
      },
      /exactly 5 colors/
    );

    // Mutually exclusive flags
    assert.throws(
      () => {
        const raw = parseCli(['octocat', '--year', '2025', '--weeks', '10']);
        resolveOptions(raw.values, raw.positionals, {});
      },
      /mutually exclusive/
    );

    // Missing username
    assert.throws(
      () => {
        delete process.env.FLAPY_USERNAME;
        const raw = parseCli([]);
        resolveOptions(raw.values, raw.positionals, {});
      },
      /Missing GitHub username/
    );

    // Invalid username
    assert.throws(
      () => {
        const raw = parseCli(['invalid username!']);
        resolveOptions(raw.values, raw.positionals, {});
      },
      /not a valid GitHub username/
    );

    // Missing token
    delete process.env.GH_TOKEN;
    const origGithubToken = process.env.GITHUB_TOKEN;
    delete process.env.GITHUB_TOKEN;
    try {
      assert.throws(
        () => {
          const raw = parseCli(['octocat']);
          resolveOptions(raw.values, raw.positionals, {});
        },
        /Missing GH_TOKEN or GITHUB_TOKEN/
      );
    } finally {
      if (origGithubToken) process.env.GITHUB_TOKEN = origGithubToken;
    }
  } finally {
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('config validation: rejects mutually exclusive date ranges in config', async () => {
  await withTempConfig({ year: 2025, weeks: 10 }, async (file, dir) => {
    await assert.rejects(
      () => loadConfig(file, dir),
      /mutually exclusive/
    );
  });
});

test('config precedence: CLI date range overrides config date range', async () => {
  const { parseCli, resolveOptions } = await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'test-token';
  try {
    // Config has year: 2024, CLI has --weeks 10.
    // CLI should win and NOT throw mutual exclusivity!
    const raw = parseCli(['octocat', '--weeks', '10']);
    const cli = resolveOptions(raw.values, raw.positionals, { year: '2024' });
    assert.equal(cli.weeks, 10);
    assert.equal(cli.rangeFrom, null);
    assert.equal(cli.rangeTo, null);
  } finally {
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});
