import test from 'node:test';
import assert from 'node:assert/strict';
import { generateFlappySvg } from '../src/flappy.mjs';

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
  assert.match(svg, /<rect x="0" y="0" width="11" height="11" rx="2\.5" fill="#1c2127"\/>/);
  assert.match(svg, /<rect x="0" y="14" width="11" height="11" rx="2\.5" fill="#04c449"\/>/);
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
  // Contains dark background color
  assert.match(defaultSvg, /fill="#15181d"/);
});

test('light theme output contains light palette colors', () => {
  const svg = generateFlappySvg([[0, 1, 2, 3, 4]], {
    theme: 'light',
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  // Light background
  assert.match(svg, /fill="#ffffff"/);
  // Light level colors
  assert.match(svg, /#ebedf0/);
  assert.match(svg, /#9be9a8/);
  assert.match(svg, /#40c463/);
  assert.match(svg, /#30a14e/);
  assert.match(svg, /#216e39/);
  // Should NOT contain dark background
  assert.doesNotMatch(svg, /fill="#15181d"/);
});

test('light theme has purple pipes (#8250df), dark does not', () => {
  // Need enough columns for pipes to generate (pipeEvery defaults to 4).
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
  // Should use prefixed CSS classes, not inline fills for levels
  assert.match(svg, /class="flapy-auto-l0"/);
  assert.match(svg, /class="flapy-auto-bg"/);
  // Should contain both dark and light colors in CSS variables
  assert.match(svg, /#15181d/);  // dark bg in CSS vars
  assert.match(svg, /#ffffff/);  // light bg in CSS vars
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

  // Extract all class="..." values from each SVG
  const extractClasses = (svg) => {
    const classes = new Set();
    for (const m of svg.matchAll(/class="([^"]+)"/g)) {
      for (const c of m[1].split(/\s+/)) classes.add(c);
    }
    return classes;
  };

  const darkClasses = extractClasses(dark);
  const lightClasses = extractClasses(light);

  // Dark theme doesn't use CSS classes for styling (inline fills), but if
  // any classes exist they must not overlap with light theme's classes.
  for (const cls of darkClasses) {
    assert.ok(!lightClasses.has(cls), `class "${cls}" appears in both dark and light SVGs`);
  }
});
