import test from 'node:test';
import assert from 'node:assert/strict';
import { generateFlappySvg } from '../src/flappy.mjs';
import { parseDate, resolveRange, toISORangeStrings, trimWeeks } from '../src/dateRange.mjs';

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

// ---- Short column rendering tests ----

test('short range (8 columns) still produces a valid SVG with bird', () => {
  const data = Array.from({ length: 8 }, (_, i) => Array(7).fill(i % 5));
  const svg = generateFlappySvg(data, {
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  assert.match(svg, /^<svg xmlns/);
  // Bird elements are present
  assert.match(svg, /fill="#f5a623"/); // bird body
  // Width should be 8*14-3 = 109
  assert.match(svg, /width="109"/);
});

test('single column still produces a valid SVG', () => {
  const svg = generateFlappySvg([[0, 1, 2, 3, 4, 0, 1]], {
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  assert.match(svg, /^<svg xmlns/);
  assert.match(svg, /width="11"/);
});

// ---- parseDate tests ----

test('parseDate: valid date', () => {
  const d = parseDate('2025-03-15');
  assert.ok(d instanceof Date);
  assert.equal(d.getUTCFullYear(), 2025);
  assert.equal(d.getUTCMonth(), 2); // 0-indexed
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
  assert.ok(parseDate('2024-02-29') instanceof Date); // 2024 is a leap year
  assert.equal(parseDate('2025-02-29'), null); // 2025 is not
});

// ---- resolveRange tests ----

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
  assert.throws(
    () => resolveRange({ year: '2004' }),
    /2005 or later/
  );
  assert.throws(
    () => resolveRange({ year: '1999' }),
    /2005 or later/
  );
});

test('resolveRange: --year rejects future years', () => {
  const futureYear = String(new Date().getUTCFullYear() + 1);
  assert.throws(
    () => resolveRange({ year: futureYear }),
    /cannot be in the future/
  );
});

test('resolveRange: --year rejects non-numeric', () => {
  assert.throws(
    () => resolveRange({ year: 'abc' }),
    /four-digit year/
  );
  assert.throws(
    () => resolveRange({ year: '20.5' }),
    /four-digit year/
  );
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
  // to should be 2021-01-01 (1 year later), which is before today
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
  // More than 366 days apart
  assert.throws(
    () => resolveRange({ from: '2023-01-01', to: '2024-06-01' }),
    /longer than 1 year/
  );
  // Exactly 367 days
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
  assert.throws(
    () => resolveRange({ weeks: '0' }),
    /between 1 and 53/
  );
});

test('resolveRange: --weeks out of range (54)', () => {
  assert.throws(
    () => resolveRange({ weeks: '54' }),
    /between 1 and 53/
  );
});

test('resolveRange: --weeks non-integer', () => {
  assert.throws(
    () => resolveRange({ weeks: '3.5' }),
    /between 1 and 53/
  );
});

test('resolveRange: --weeks non-numeric', () => {
  assert.throws(
    () => resolveRange({ weeks: 'abc' }),
    /between 1 and 53/
  );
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
  const from = new Date(Date.UTC(2025, 2, 5)); // March 5
  const to = new Date(Date.UTC(2025, 8, 9));   // September 9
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

// ---- CLI parsing tests (mocked fetch via generate.mjs imports) ----

test('parseCli: --year flag is parsed', async () => {
  const { parseCli } = await import('../generate.mjs');
  // Set required env vars
  const origToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'test-token';
  try {
    const cli = parseCli(['octocat', '--year', '2024']);
    assert.equal(cli.rangeFrom.getUTCFullYear(), 2024);
    assert.equal(cli.rangeTo.getUTCFullYear(), 2024);
    assert.equal(cli.weeks, null);
  } finally {
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('parseCli: --weeks flag is parsed', async () => {
  const { parseCli } = await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'test-token';
  try {
    const cli = parseCli(['octocat', '--weeks', '8']);
    assert.equal(cli.weeks, 8);
    assert.equal(cli.rangeFrom, null);
    assert.equal(cli.rangeTo, null);
  } finally {
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('parseCli: --from and --to flags are parsed', async () => {
  const { parseCli } = await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'test-token';
  try {
    const cli = parseCli(['octocat', '--from', '2025-03-01', '--to', '2025-08-31']);
    assert.equal(cli.rangeFrom.getUTCFullYear(), 2025);
    assert.equal(cli.rangeFrom.getUTCMonth(), 2);
    assert.equal(cli.rangeTo.getUTCMonth(), 7);
  } finally {
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('parseCli: env fallbacks FLAPY_YEAR and FLAPY_WEEKS', async () => {
  const { parseCli } = await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  const origYear = process.env.FLAPY_YEAR;
  const origWeeks = process.env.FLAPY_WEEKS;
  process.env.GH_TOKEN = 'test-token';

  // FLAPY_YEAR
  process.env.FLAPY_YEAR = '2023';
  delete process.env.FLAPY_WEEKS;
  try {
    const cli = parseCli(['octocat']);
    assert.equal(cli.rangeFrom.getUTCFullYear(), 2023);
  } finally {
    if (origYear === undefined) delete process.env.FLAPY_YEAR;
    else process.env.FLAPY_YEAR = origYear;
  }

  // FLAPY_WEEKS
  delete process.env.FLAPY_YEAR;
  process.env.FLAPY_WEEKS = '10';
  try {
    const cli2 = parseCli(['octocat']);
    assert.equal(cli2.weeks, 10);
  } finally {
    if (origWeeks === undefined) delete process.env.FLAPY_WEEKS;
    else process.env.FLAPY_WEEKS = origWeeks;
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

test('parseCli: CLI flags override env fallbacks', async () => {
  const { parseCli } = await import('../generate.mjs');
  const origToken = process.env.GH_TOKEN;
  const origYear = process.env.FLAPY_YEAR;
  process.env.GH_TOKEN = 'test-token';
  process.env.FLAPY_YEAR = '2020';
  try {
    const cli = parseCli(['octocat', '--year', '2024']);
    assert.equal(cli.rangeFrom.getUTCFullYear(), 2024);
  } finally {
    if (origYear === undefined) delete process.env.FLAPY_YEAR;
    else process.env.FLAPY_YEAR = origYear;
    if (origToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = origToken;
  }
});

// ---- Mocked fetch tests: verify correct GraphQL variables ----

test('mocked fetch: default run sends no from/to variables', async () => {
  const { convertWeeksToColumns, QUERY } = await import('../generate.mjs');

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
  const { trimWeeks } = await import('../src/dateRange.mjs');

  // Simulate 52 weeks of data
  const weeks = Array.from({ length: 52 }, (_, wi) => ({
    contributionDays: Array.from({ length: 7 }, (_, di) => ({
      contributionLevel: 'FIRST_QUARTILE',
      weekday: di,
    })),
  }));

  const columns = convertWeeksToColumns(weeks);
  assert.equal(columns.length, 52);

  const trimmed = trimWeeks(columns, 8);
  assert.equal(trimmed.length, 8);

  // The trimmed columns should be valid for SVG generation
  const svg = generateFlappySvg(trimmed, {
    sets: [{ patterns: ['wave'], gapRows: 3 }],
  });
  assert.match(svg, /^<svg xmlns/);
  // Width for 8 columns: 8*14-3 = 109
  assert.match(svg, /width="109"/);
});

test('QUERY includes from and to parameters', async () => {
  const { QUERY } = await import('../generate.mjs');
  assert.match(QUERY, /\$from:\s*DateTime/);
  assert.match(QUERY, /\$to:\s*DateTime/);
  assert.match(QUERY, /contributionsCollection\(from:\s*\$from,\s*to:\s*\$to\)/);
});
