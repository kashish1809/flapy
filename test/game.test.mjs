import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

import {
  generateGameSvg,
  GAME_THEMES,
  buildPillars,
  passTiming,
  simulateFlight,
} from '../src/game.mjs';
import { generateFlappySvg } from '../src/flappy.mjs';
import { loadConfig } from '../src/config.mjs';

// ---- helpers ---------------------------------------------------------------

/** Deterministic sample grid; `blanks` nulls out the last few days like a real calendar. */
function sampleColumns(n, seed = 42, blanks = 0) {
  let s = seed;
  const next = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const cols = Array.from({ length: n }, () =>
    Array.from({ length: 7 }, () => {
      const r = next();
      return r < 0.35 ? 0 : r < 0.6 ? 1 : r < 0.8 ? 2 : r < 0.93 ? 3 : 4;
    })
  );
  for (let i = 0; i < blanks && n > 0; i++) cols[n - 1][6 - (i % 7)] = null;
  return cols;
}

const attr = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

/**
 * Check every SMIL animation the way a browser would: one that breaks these
 * rules is silently ignored, which freezes whatever it was animating.
 */
function assertAnimationsValid(svg, label) {
  const tags = svg.match(/<(?:animate|animateTransform)\b[^>]*>/g) ?? [];
  assert.ok(tags.length > 0, `${label}: no animations`);
  for (const tag of tags) {
    const kt = attr(tag, 'keyTimes').split(';').map(Number);
    const values = attr(tag, 'values').split(';');
    const mode = attr(tag, 'calcMode') ?? 'linear';
    assert.equal(kt[0], 0, `${label}: keyTimes must start at 0: ${tag.slice(0, 160)}`);
    for (let i = 1; i < kt.length; i++) {
      assert.ok(kt[i] >= kt[i - 1], `${label}: keyTimes go backwards at ${i}: ${tag.slice(0, 160)}`);
    }
    assert.ok(kt.every((k) => k >= 0 && k <= 1 && Number.isFinite(k)), `${label}: keyTime out of range`);
    assert.equal(values.length, kt.length, `${label}: values/keyTimes count mismatch: ${tag.slice(0, 160)}`);
    if (mode !== 'discrete') assert.equal(kt[kt.length - 1], 1, `${label}: keyTimes must end at 1`);
    if (mode === 'spline') {
      const splines = attr(tag, 'keySplines').split(';');
      assert.equal(splines.length, kt.length - 1, `${label}: keySplines count`);
      for (const sp of splines) {
        const nums = sp.trim().split(/\s+/).map(Number);
        assert.equal(nums.length, 4);
        assert.ok(nums.every((v) => v >= 0 && v <= 1));
      }
    }
    assert.doesNotMatch(tag, /NaN|undefined|Infinity/, `${label}: bad number in ${tag.slice(0, 160)}`);
    assert.match(attr(tag, 'dur'), /^\d+(\.\d+)?s$/);
  }
}

/** Tags open and close in order; every href and class points at something real. */
function assertWellFormed(svg, label) {
  const stack = [];
  const body = svg.replace(/<style>[\s\S]*?<\/style>/, '<style></style>');
  for (const m of body.matchAll(/<(\/?)([a-zA-Z][\w:-]*)\b[^>]*?(\/?)>/g)) {
    const [, close, name, self] = m;
    if (self) continue;
    if (close) assert.equal(stack.pop(), name, `${label}: mismatched </${name}>`);
    else stack.push(name);
  }
  assert.deepEqual(stack, [], `${label}: unclosed tags`);
  assert.doesNotMatch(svg, /NaN|undefined/, `${label}: NaN/undefined in output`);

  const ids = new Set([...svg.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  for (const [, ref] of svg.matchAll(/href="#([^"]+)"/g)) {
    assert.ok(ids.has(ref), `${label}: href to missing #${ref}`);
  }
  const css = svg.match(/<style>([\s\S]*?)<\/style>/)[1];
  for (const [, list] of svg.matchAll(/\sclass="([^"]+)"/g)) {
    for (const cls of list.split(/\s+/)) {
      assert.ok(css.includes(`.${cls}{`), `${label}: class "${cls}" has no CSS rule`);
    }
  }
}

const countOf = (svg, re) => (svg.match(re) ?? []).length;

// ---- output shape ------------------------------------------------------------

test('game: valid SVG root sized to the grid plus the score strip', () => {
  const svg = generateGameSvg(sampleColumns(53));
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="739" height="117" viewBox="0 0 739 117"/);
  assert.match(svg, /role="img"/);
  assert.match(svg, /<\/svg>\n$/);
});

test('game: one block per real day, none for missing days', () => {
  const cols = sampleColumns(20, 7, 5);
  const days = cols.flat().filter((v) => v != null).length;
  const svg = generateGameSvg(cols);
  assert.equal(countOf(svg, /<use href=/g), days);
});

test('game: empty input falls back to a full placeholder grid', () => {
  const svg = generateGameSvg([]);
  assert.match(svg, /width="725"/);
  assert.equal(countOf(svg, /<use href=/g), 52 * 7);
});

test('game: deterministic, and the seed follows the data', () => {
  const a = generateGameSvg(sampleColumns(53, 1));
  assert.equal(a, generateGameSvg(sampleColumns(53, 1)));
  assert.notEqual(a, generateGameSvg(sampleColumns(53, 2)));
  assert.equal(generateGameSvg(sampleColumns(53, 1), { seed: 5 }), generateGameSvg(sampleColumns(53, 1), { seed: 5 }));
});

test('game: no scripts, external requests or url() in any theme', () => {
  for (const theme of GAME_THEMES) {
    const svg = generateGameSvg(sampleColumns(30), { theme });
    assert.doesNotMatch(svg, /<script/i, theme);
    assert.doesNotMatch(svg, /url\(/i, theme);
    assert.doesNotMatch(svg, /https?:\/\/(?!www\.w3\.org\/2000\/svg")/, theme);
    assert.doesNotMatch(svg, /\son\w+=/i, theme);
  }
});

// ---- animation validity across sizes and options -------------------------------

test('game: every animation is valid and every reference resolves, for all grid widths', () => {
  for (let n = 1; n <= 60; n++) {
    const svg = generateGameSvg(sampleColumns(n, n, n % 6));
    assertAnimationsValid(svg, `${n} cols`);
    assertWellFormed(svg, `${n} cols`);
  }
});

test('game: valid for every theme and crash setting', () => {
  for (const theme of GAME_THEMES) {
    for (const crashEvery of [0, 1, 2, 15, 100]) {
      const svg = generateGameSvg(sampleColumns(53, 3, 4), { theme, crashEvery });
      assertAnimationsValid(svg, `${theme}/${crashEvery}`);
      assertWellFormed(svg, `${theme}/${crashEvery}`);
    }
  }
});

test('game: valid for many different data sets (crash lands on varied pillars)', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const svg = generateGameSvg(sampleColumns(53, seed * 7919));
    assertAnimationsValid(svg, `seed ${seed}`);
  }
});

// ---- flight physics ---------------------------------------------------------

test('game: the bird never touches a pillar on a normal flight, at any width', () => {
  for (let n = 1; n <= 60; n++) {
    const timing = passTiming(n * 14 - 3);
    for (const pattern of [0, 1]) {
      const pillars = buildPillars(n, pattern);
      const sim = simulateFlight(pillars, timing);
      assert.equal(sim.crash, null, `${n} cols, pattern ${pattern}: unexpected crash`);
      if (pillars.length) assert.ok(sim.minClear > 0, `${n} cols, pattern ${pattern}: clearance ${sim.minClear}`);
    }
  }
});

test('game: a planned crash hits exactly the chosen pillar, either way, at any width', () => {
  for (let n = 4; n <= 60; n++) {
    const timing = passTiming(n * 14 - 3);
    for (const pattern of [0, 1]) {
      const pillars = buildPillars(n, pattern);
      pillars.forEach((pl, k) => {
        for (const mistake of ['drop', 'flap']) {
          if (mistake === 'drop' && pl.gapTop >= 4) continue; // no lower pipe
          if (mistake === 'flap' && pl.gapTop <= 0) continue; // no upper pipe
          const sim = simulateFlight(pillars, timing, k, mistake);
          assert.equal(sim.crash?.pillar, k, `${n} cols, pattern ${pattern}, pillar ${k}, ${mistake}`);
          assert.ok(sim.minClear > 0, `${n} cols: clipped an earlier pillar before crashing at ${k}`);
        }
      });
    }
  }
});

test('game: neighbouring gaps never differ by more than 2 rows', () => {
  for (const pattern of [0, 1]) {
    const pillars = buildPillars(60, pattern);
    for (let i = 1; i < pillars.length; i++) {
      assert.ok(Math.abs(pillars[i].gapTop - pillars[i - 1].gapTop) <= 2);
    }
  }
});

// ---- crash schedule --------------------------------------------------------------

test('game: one crash per block of crashEvery passes, 4 blocks baked in', () => {
  const cols = sampleColumns(53);
  const { pass } = passTiming(739);
  const svg = generateGameSvg(cols, { crashEvery: 15 });
  assert.equal(countOf(svg, />GAME OVER</g), 4);
  assert.match(svg, new RegExp(`dur="${Number((pass * 60).toFixed(3))}s"`));

  const odd = generateGameSvg(cols, { crashEvery: 3 }); // 3 * 4 is even: still 4 blocks
  assert.equal(countOf(odd, />GAME OVER</g), 4);
});

test('game: crashEvery 0 or a grid too small for pillars means no crash', () => {
  assert.equal(countOf(generateGameSvg(sampleColumns(53), { crashEvery: 0 }), /GAME OVER/g), 0);
  assert.equal(countOf(generateGameSvg(sampleColumns(3)), /GAME OVER/g), 0);
  assert.equal(countOf(generateGameSvg(sampleColumns(4)), />GAME OVER</g), 4);
});

test('game: crash scores vary and stay within the number of pillars', () => {
  const scores = new Set();
  for (let seed = 1; seed <= 30; seed++) {
    const svg = generateGameSvg(sampleColumns(53, seed));
    for (const [, s] of svg.matchAll(/>score (\d+)</g)) scores.add(Number(s));
  }
  const pillars = buildPillars(53, 0).length;
  assert.ok(scores.size >= 5, `only saw scores ${[...scores]}`);
  assert.ok([...scores].every((s) => s >= 0 && s < pillars));
});

test('game: rejects bad crashEvery values', () => {
  for (const bad of [-1, 1.5, 101, '15', NaN]) {
    assert.throws(() => generateGameSvg(sampleColumns(10), { crashEvery: bad }), /crashEvery/);
  }
});

// ---- themes and colours ------------------------------------------------------------

test('game: each palette puts its own colours in the CSS', () => {
  const expect = {
    dark: '#39d353',
    green: '#39d353',
    ocean: '#80ccff',
    ember: '#fdba74',
    violet: '#d2a8ff',
    sakura: '#fbcfe8',
    mono: '#f0f0f0',
    light: '#216e39',
  };
  for (const [theme, l4] of Object.entries(expect)) {
    const svg = generateGameSvg(sampleColumns(20), { theme });
    assert.match(svg, new RegExp(`\\.fg-${theme}-l4\\{fill:${l4}\\}`), theme);
  }
  assert.match(generateGameSvg(sampleColumns(20), { theme: 'ocean' }), /\.fg-ocean-bg\{fill:#0d1117\}/);
  assert.match(generateGameSvg(sampleColumns(20), { theme: 'light' }), /\.fg-light-bg\{fill:#ffffff\}/);
});

test('game: auto theme switches palettes with prefers-color-scheme', () => {
  const svg = generateGameSvg(sampleColumns(20), { theme: 'auto' });
  assert.match(svg, /@media \(prefers-color-scheme: light\)\{[\s\S]*\.fg-auto-bg\{fill:#ffffff\}/);
  assert.match(svg, /\.fg-auto-bg\{fill:#0d1117\}/);
});

test('game: unknown theme throws a clear error', () => {
  assert.throws(() => generateGameSvg(sampleColumns(5), { theme: 'neon' }), /Unknown theme "neon"/);
});

test('game: colour overrides apply, and pipe colours the score bar', () => {
  const svg = generateGameSvg(sampleColumns(20), {
    theme: 'ocean',
    colors: { bird: '#ff6600', pipe: '#8250df', levels: ['#000001', '#000002', '#000003', '#000004', '#000005'] },
  });
  assert.match(svg, /\.fg-ocean-bb\{fill:#ff6600\}/);
  assert.match(svg, /\.fg-ocean-bar\{fill:#8250df\}/);
  assert.match(svg, /\.fg-ocean-l4\{fill:#000005\}/);
  // without a pipe override the bar uses the palette's deep shade (level 1)
  const plain = generateGameSvg(sampleColumns(20), { theme: 'ocean', colors: { levels: ['#000001', '#000002', '#000003', '#000004', '#000005'] } });
  assert.match(plain, /\.fg-ocean-bar\{fill:#000002\}/);
});

test('game: transparent background drops the background rect but keeps the GAME OVER dimmer', () => {
  const svg = generateGameSvg(sampleColumns(20), { colors: { background: 'transparent' } });
  assert.doesNotMatch(svg, /class="fg-dark-bg"/);
  assert.match(svg, /\.fg-dark-ov\{fill:#0d1117\}/);
});

test('game: per-theme overrides in auto mode', () => {
  const svg = generateGameSvg(sampleColumns(20), {
    theme: 'auto',
    colors: { dark: { bird: '#123456' }, light: { bird: '#abcdef' } },
  });
  const [darkPart, lightPart] = svg.split('@media');
  assert.match(darkPart, /\.fg-auto-bb\{fill:#123456\}/);
  assert.match(lightPart, /\.fg-auto-bb\{fill:#abcdef\}/);
});

test('game: colour injection is rejected', () => {
  for (const bad of ['red', '#12345g', '#fff;}', 'url(#x)', '</style><script>']) {
    assert.throws(() => generateGameSvg(sampleColumns(5), { colors: { bird: bad } }), /Invalid color/);
  }
});

test('game: dark and light SVGs share no class names or ids', () => {
  const names = (svg) =>
    new Set([...svg.matchAll(/(?:class|id)="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)));
  const dark = names(generateGameSvg(sampleColumns(20), { theme: 'dark' }));
  const light = names(generateGameSvg(sampleColumns(20), { theme: 'light' }));
  assert.deepEqual([...dark].filter((n) => light.has(n)), []);
});

test('game: idPrefix must be a safe CSS identifier', () => {
  assert.throws(() => generateGameSvg(sampleColumns(5), { idPrefix: 'x"><script>' }), /idPrefix/);
  assert.throws(() => generateGameSvg(sampleColumns(5), { idPrefix: '1abc' }), /idPrefix/);
  assert.match(generateGameSvg(sampleColumns(5), { idPrefix: 'me-' }), /id="me-c0"/);
});

// ---- score bar ------------------------------------------------------------

test('game: score strip is a flat bar plus the number, with no label, track or flag', () => {
  const svg = generateGameSvg(sampleColumns(53));
  assert.doesNotMatch(svg, /SCORE/);
  assert.match(svg, /<rect x="0" y="104" width="0" height="8" class="fg-dark-bar">/);
  assert.doesNotMatch(svg, /class="fg-dark-bar"[^>]*\srx=/); // square corners
  assert.equal(countOf(svg, /width="2.5" height="2.5"/g), 0); // no flag squares
  assert.match(svg, /\.fg-dark-bar\{fill:#0e4429\}/);
  assert.match(generateGameSvg(sampleColumns(53), { theme: 'light' }), /\.fg-light-bar\{fill:#30a14e\}/);
  const pillars = buildPillars(53, 0).length;
  // one text per possible score, in the normal HUD and each crash HUD
  assert.equal(countOf(svg, /class="fg-dark-tx fg-dark-sc"/g), (pillars + 1) * 5);
});

test('game: narrow grids drop what does not fit instead of overflowing', () => {
  const tiny = generateGameSvg(sampleColumns(3));
  assert.match(tiny, /height="95"/); // no score strip
  assert.doesNotMatch(tiny, /SCORE/);
  const small = generateGameSvg(sampleColumns(10));
  assert.doesNotMatch(small, />SCORE</);
  for (const [, x, w] of small.matchAll(/<rect x="([\d.-]+)"[^>]*?width="([\d.]+)"/g)) {
    assert.ok(Number(x) + Number(w) <= 10 * 14 - 3 + 0.01, `rect overflows: x=${x} w=${w}`);
  }
});

// ---- CLI integration --------------------------------------------------------------

async function withEnv(vars, fn) {
  const saved = {};
  for (const k of Object.keys(vars)) {
    saved[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const cliEnv = { GH_TOKEN: 'test-token', FLAPY_MODE: undefined, FLAPY_THEME: undefined };

test('cli: game is the default mode; --mode classic and FLAPY_MODE switch it', async () => {
  const { parseCli, resolveOptions } = await import('../generate.mjs');
  await withEnv(cliEnv, () => {
    const a = parseCli(['octocat']);
    assert.equal(resolveOptions(a.values, a.positionals, {}).mode, 'game');
    const b = parseCli(['octocat', '--mode', 'classic']);
    assert.equal(resolveOptions(b.values, b.positionals, {}).mode, 'classic');
    const c = parseCli(['octocat', '-m', 'classic']);
    assert.equal(resolveOptions(c.values, c.positionals, { mode: 'game' }).mode, 'classic');
  });
  await withEnv({ ...cliEnv, FLAPY_MODE: 'classic' }, () => {
    const d = parseCli(['octocat']);
    assert.equal(resolveOptions(d.values, d.positionals, { mode: 'game' }).mode, 'classic');
  });
});

test('cli: invalid mode and mode/theme mismatches give clear errors', async () => {
  const { parseCli, resolveOptions } = await import('../generate.mjs');
  await withEnv(cliEnv, () => {
    const bad = parseCli(['octocat', '--mode', 'arcade']);
    assert.throws(() => resolveOptions(bad.values, bad.positionals, {}), /Unknown mode "arcade"/);
    const ocean = parseCli(['octocat', '--theme', 'ocean']);
    assert.equal(resolveOptions(ocean.values, ocean.positionals, {}).theme, 'ocean');
    const classicOcean = parseCli(['octocat', '--mode', 'classic', '--theme', 'ocean']);
    assert.throws(
      () => resolveOptions(classicOcean.values, classicOcean.positionals, {}),
      /only available in game mode/
    );
  });
});

test('cli: --crash-every parses whole numbers 0-100 and rejects the rest', async () => {
  const { parseCli, resolveOptions } = await import('../generate.mjs');
  await withEnv(cliEnv, () => {
    const def = parseCli(['octocat']);
    assert.equal(resolveOptions(def.values, def.positionals, {}).crashEvery, 15);
    assert.equal(resolveOptions(def.values, def.positionals, { crashEvery: 4 }).crashEvery, 4);
    for (const [arg, want] of [['0', 0], ['7', 7], ['100', 100]]) {
      const raw = parseCli(['octocat', '--crash-every', arg]);
      assert.equal(resolveOptions(raw.values, raw.positionals, { crashEvery: 4 }).crashEvery, want);
    }
    for (const arg of ['-1', '1.5', 'abc', '101', '']) {
      const raw = parseCli(['octocat', `--crash-every=${arg}`]);
      assert.throws(() => resolveOptions(raw.values, raw.positionals, {}), /--crash-every/);
    }
  });
});

test('cli: renderOutputs writes game SVGs; --all-themes uses the chosen palette for dark', async () => {
  const { parseCli, resolveOptions, renderOutputs } = await import('../generate.mjs');
  const cols = sampleColumns(30);
  await withEnv(cliEnv, () => {
    const raw = parseCli(['octocat', '--theme', 'ocean', '--all-themes', '-o', 'out/x.svg']);
    const outs = renderOutputs(cols, resolveOptions(raw.values, raw.positionals, {}));
    assert.deepEqual(outs.map((o) => o.file), [path.join('out', 'flapy-dark.svg'), path.join('out', 'flapy-light.svg')]);
    assert.match(outs[0].svg, /\.fg-ocean-l4\{fill:#80ccff\}/);
    assert.match(outs[1].svg, /\.fg-light-bg\{fill:#ffffff\}/);

    const one = parseCli(['octocat', '--crash-every', '0']);
    const [single] = renderOutputs(cols, resolveOptions(one.values, one.positionals, {}));
    assert.equal(single.file, 'dist/flapy.svg');
    assert.doesNotMatch(single.svg, /GAME OVER/);
  });
});

test('cli: classic mode output is unchanged by the game mode work', async () => {
  const { parseCli, resolveOptions, renderOutputs } = await import('../generate.mjs');
  const cols = sampleColumns(30);
  await withEnv(cliEnv, () => {
    const raw = parseCli(['octocat', '--mode', 'classic', '--all-themes']);
    const outs = renderOutputs(cols, resolveOptions(raw.values, raw.positionals, {}));
    assert.equal(outs[0].svg, generateFlappySvg(cols, { duration: 14, theme: 'dark' }));
    assert.equal(outs[1].svg, generateFlappySvg(cols, { duration: 14, theme: 'light' }));
    const auto = parseCli(['octocat', '--mode', 'classic', '--theme', 'auto']);
    const [a] = renderOutputs(cols, resolveOptions(auto.values, auto.positionals, {}));
    assert.equal(a.svg, generateFlappySvg(cols, { duration: 14, theme: 'auto' }));
  });
});

test('cli: config colors.dark applies to dark game palettes', async () => {
  const { buildColorsForTheme } = await import('../generate.mjs');
  const config = { bird: '#111111', dark: { bird: '#222222' }, light: { bird: '#333333' } };
  assert.equal(buildColorsForTheme(null, config, 'ocean').bird, '#222222');
  assert.equal(buildColorsForTheme(null, config, 'dark').bird, '#222222');
  assert.equal(buildColorsForTheme(null, config, 'light').bird, '#333333');
});

// ---- config file ------------------------------------------------------------------

async function withConfig(data, fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flapy-game-'));
  const file = path.join(dir, 'flapy.config.json');
  await fs.writeFile(file, JSON.stringify(data), 'utf8');
  try {
    return await fn(file, dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('config: mode, crashEvery and game themes are accepted', async () => {
  await withConfig({ mode: 'game', crashEvery: 0, theme: 'sakura' }, async (file, dir) => {
    const config = await loadConfig(file, dir);
    assert.equal(config.mode, 'game');
    assert.equal(config.crashEvery, 0);
    assert.equal(config.theme, 'sakura');
  });
});

test('config: bad mode and crashEvery are rejected with the file path', async () => {
  for (const data of [{ mode: 'arcade' }, { crashEvery: -2 }, { crashEvery: 2.5 }, { crashEvery: '10' }, { crashEvery: 101 }]) {
    await withConfig(data, async (file, dir) => {
      await assert.rejects(() => loadConfig(file, dir), (err) => err.message.includes(file));
    });
  }
});
