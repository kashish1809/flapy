// Game mode generator.
//
// Each pass of the animation:
//   1. The contribution grid is shown as-is.
//   2. Every block shakes loose and scatters.
//   3. Blocks fly into pillars (busiest days first); the rest of the grid dims.
//   4. A bird with tap-and-fall physics flies through the pillar gaps while a
//      score counter and a finishing bar track its progress.
//   5. Pillars crumble once the bird is past, and the grid reforms.
//
// One pass in every `crashEvery` goes wrong: at a random pillar the "player"
// misses a tap (or taps once too often), the bird hits the pipe, falls, and a
// GAME OVER card shows the score. SVG has no runtime randomness, so the crash
// schedule is baked in from a seed derived from the contribution data.
//
// Output is pure SVG + SMIL + CSS: no scripts, no external requests.

import { mergeColorOverrides } from "./colors.mjs";
import { mulberry32, normalizeColumns } from "./flappy.mjs";

// ---- grid -----------------------------------------------------------------
const ROWS = 7;
const CELL = 11;
const GAP = 3;
const PITCH = CELL + GAP;
const H = ROWS * PITCH - GAP; // grid height in px

// ---- pillars --------------------------------------------------------------
const PILLAR_EVERY = 7; // a pillar every N columns
const PILLAR_OFFSET = 2; // column of the first pillar
const PILLAR_W = 2; // pillar width in columns
const PW = PILLAR_W * PITCH - GAP; // pillar width in px
const GAP_ROWS = 3; // height of the gap the bird flies through
const MAX_TOP = ROWS - GAP_ROWS;
const MAX_STEP = 2; // max gap change (rows) between neighbouring pillars

// Gap position (top row) for pillar k. One pattern per pass, cycled.
const PATTERNS = [
  (k) => Math.round((MAX_TOP / 2) * (1 + Math.sin(k * 0.95))), // wave
  (k) => {
    const period = MAX_TOP * 2;
    const m = k % period;
    return m <= MAX_TOP ? m : period - m;
  }, // stairs
];

// ---- bird + physics -------------------------------------------------------
const BIRD = { beak: 13, tail: 15, half: 7.3 }; // extents from its centre
const SPEED = 75; // px per second, horizontal
const FPS = 60; // simulation steps per second
const GRAVITY = 1300; // px/s^2
const TAP = -170; // vertical speed right after a tap
const VMAX = 360; // terminal fall speed
const X0 = -BIRD.tail - 4; // bird starts just off the left edge

// ---- timeline within one pass (seconds) -----------------------------------
const T = {
  breakStart: 0.9, // grid starts to shake loose
  wobble: 0.35, // left-to-right stagger of the break
  scatter: 0.55, // time to scatter
  formStart: 1.6, // blocks begin flying into pillars
  formSpread: 1.4, // left-to-right stagger of the formation
  formMove: 0.7, // time for one block to reach its slot
  flyStart: 3.9, // bird enters (all pillars are built by now)
  settle: 0.6, // after the bird leaves, before the grid reforms
  reformDur: 0.6, // grid fading back in
  rest: 0.2, // full grid shown before the next pass
  linger: 1.0, // a pillar stands this long after the bird clears it
  crumble: 0.55, // time for a pillar block to fall away
};

const HUD = 22; // height of the score strip under the grid
const DIM = 0.07; // opacity of blocks that are not part of a pillar
const CRASH_BLOCKS_MIN = 4; // crash blocks baked into one SVG (more = more variety)
const MAX_CRASH_EVERY = 100;

const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

// ---- themes ---------------------------------------------------------------
const ORANGE_BIRD = {
  birdBody: "#f5a623",
  birdTail: "#c9790a",
  birdWing: "#c9790a",
  birdBelly: "#ffe0a3",
  birdBeak: "#e8521d",
  birdEye: "#1a1a1a",
  birdGlint: "#ffffff",
};
const bird = (body, dark, belly, beak) => ({
  birdBody: body,
  birdTail: dark,
  birdWing: dark,
  birdBelly: belly,
  birdBeak: beak,
  birdEye: "#1a1a1a",
  birdGlint: "#ffffff",
});
const onBlack = (levels, birdColors) => ({
  background: "#000000",
  text: "#e6edf3",
  levels,
  ...birdColors,
});

const PALETTES = {
  green: onBlack(["#161b22", "#0e4429", "#006d32", "#26a641", "#39d353"], ORANGE_BIRD),
  ocean: onBlack(["#161b22", "#0a3069", "#0550ae", "#218bff", "#80ccff"], bird("#ffd33d", "#b08800", "#fff5b1", "#f97316")),
  ember: onBlack(["#1a1412", "#5c1d0c", "#9a3412", "#ea580c", "#fdba74"], bird("#38bdf8", "#0369a1", "#e0f2fe", "#fbbf24")),
  violet: onBlack(["#17141f", "#3b1d6e", "#6d28d9", "#a371f7", "#d2a8ff"], ORANGE_BIRD),
  sakura: onBlack(["#1c1418", "#5c1a3a", "#9d174d", "#ec4899", "#fbcfe8"], bird("#22d3ee", "#0e7490", "#cffafe", "#f59e0b")),
  mono: onBlack(["#161616", "#3a3a3a", "#6b6b6b", "#a3a3a3", "#f0f0f0"], bird("#ff4d4d", "#b91c1c", "#ffd0d0", "#f59e0b")),
  light: {
    background: "#ffffff",
    text: "#24292f",
    levels: ["#ebedf0", "#9be9a8", "#40c463", "#30a14e", "#216e39"],
    birdBody: "#e8912d",
    birdTail: "#b35900",
    birdWing: "#b35900",
    birdBelly: "#ffd699",
    birdBeak: "#cf3d0e",
    birdEye: "#24292f",
    birdGlint: "#ffffff",
  },
};
PALETTES.dark = PALETTES.green;

/** Theme names accepted by game mode ("auto" follows the viewer's system). */
export const GAME_THEMES = [...Object.keys(PALETTES), "auto"];

// ---- small helpers --------------------------------------------------------
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const f = (n, d = 2) => {
  const s = Number(n.toFixed(d)).toString();
  return s === "-0" ? "0" : s;
};

/** Stable 32-bit hash of the grid, so the seed follows the data. */
function hashColumns(cols) {
  let h = 0x811c9dc5;
  for (const col of cols) {
    for (const v of col) {
      h ^= v == null ? 9 : v;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    h ^= 255;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** Decimal places for keyTimes so a step stays under ~2 ms of real time. */
const ktDigits = (dur) => clamp(Math.ceil(Math.log10(dur / 0.002)), 4, 8);

/**
 * Build the keyTimes / values strings for one animation and check them.
 * frames: [{ t, v, ease? }] with t in seconds, from 0 to dur.
 * Throws if the timeline runs backwards or does not span the full duration,
 * because browsers silently drop such animations.
 */
function timeline(frames, dur, { discrete = false } = {}) {
  const digits = ktDigits(dur);
  const out = [];
  for (const fr of frames) {
    const prev = out[out.length - 1];
    if (prev && fr.t < prev.t - 1e-9) {
      throw new Error(`flapy game: keyTimes go backwards (${prev.t} > ${fr.t})`);
    }
    // Two frames at the same moment: keep the later one for discrete
    // animations (a step), drop exact duplicates otherwise.
    if (prev && Math.abs(fr.t - prev.t) < 1e-9 && (discrete || fr.v === prev.v)) {
      out[out.length - 1] = fr;
      continue;
    }
    out.push(fr);
  }
  if (!out.length || Math.abs(out[0].t) > 1e-9) throw new Error("flapy game: timeline must start at 0");
  if (!discrete && Math.abs(out[out.length - 1].t - dur) > 1e-6) {
    throw new Error("flapy game: timeline must end at its duration");
  }
  return {
    keyTimes: out.map((x) => f(clamp(x.t / dur, 0, 1), digits)).join(";"),
    values: out.map((x) => x.v).join(";"),
    frames: out,
  };
}

const animAttrs = (tl, dur) => `keyTimes="${tl.keyTimes}" dur="${f(dur, 3)}s" repeatCount="indefinite"`;

/** A discrete on/off opacity animation from [t, value] steps. */
function stepOpacity(steps, dur) {
  const tl = timeline(steps.map(([t, v]) => ({ t, v })), dur, { discrete: true });
  return `<animate attributeName="opacity" values="${tl.values}" calcMode="discrete" ${animAttrs(tl, dur)}/>`;
}

/** A linear animation of one attribute from [t, value] points. */
function linearAttr(attr, points, dur) {
  const tl = timeline(points.map(([t, v]) => ({ t, v })), dur);
  return `<animate attributeName="${attr}" values="${tl.values}" ${animAttrs(tl, dur)}/>`;
}

// ---- layout + simulation (exported for tests) ------------------------------

/** Pillars for one pattern on a grid `numCols` columns wide. */
export function buildPillars(numCols, patternIndex) {
  const pattern = PATTERNS[patternIndex % PATTERNS.length];
  const pillars = [];
  let prev = null;
  for (let c = PILLAR_OFFSET, k = 0; c + PILLAR_W <= numCols; c += PILLAR_EVERY, k++) {
    let gapTop = clamp(pattern(k), 0, MAX_TOP);
    // a player can only climb or drop so far between two pillars
    if (prev != null) gapTop = clamp(gapTop, prev - MAX_STEP, prev + MAX_STEP);
    pillars.push({ col: c, x: c * PITCH, gapTop });
    prev = gapTop;
  }
  return pillars;
}

/** Pass timings for a grid of the given pixel width. */
export function passTiming(width) {
  const x1 = width + 40; // bird leaves just past the right edge
  const flight = (x1 - X0) / SPEED;
  const flyEnd = T.flyStart + flight;
  const reform = flyEnd + T.settle;
  // one decimal so the long crash cycle stays an exact multiple of the loop
  const pass = Math.ceil((reform + T.reformDur + T.rest) * 10) / 10;
  return { x1, flight, flyEnd, reform, pass };
}

const gapCenter = (p) => p.gapTop * PITCH + (GAP_ROWS * PITCH - GAP) / 2;

/**
 * Fly the bird through `pillars`. With crashAt >= 0 the player misjudges that
 * pillar: "drop" = stops tapping and falls into the lower pipe, "flap" = keeps
 * tapping into the upper pipe. Returns frames (times relative to the pass),
 * the smallest clearance at any pillar that was flown through, the crash, and
 * when each pillar was fully cleared.
 */
export function simulateFlight(pillars, timing, crashAt = -1, mistake = "drop") {
  const dt = 1 / FPS;
  const steps = Math.ceil(timing.flight * FPS);
  const ground = H - BIRD.half + 1;
  let y = pillars.length ? gapCenter(pillars[0]) : H / 2;
  let vy = 0;
  let x = X0;
  let vx = SPEED;
  let sinceTap = 1;
  let tilt = 0;
  let crash = null;
  let minClear = Infinity;
  const frames = [];

  for (let s = 0; s <= steps; s++) {
    const t = Math.min(s * dt, timing.flight);
    if (!crash) {
      x = X0 + SPEED * t;
      const next = pillars.find((p) => p.x + PW + BIRD.tail > x) ?? pillars[pillars.length - 1];
      const target = (next ? gapCenter(next) : H / 2) + 5;
      const fumble = crashAt >= 0 && x > pillars[crashAt].x - 30;
      // a steady player taps once the bird has fallen below the gap centre;
      // a fumbling one either stops tapping or keeps tapping on the way up
      const tap = !fumble ? y > target && vy > 0 : mistake === "flap" && vy > -40;
      if (tap) {
        vy = TAP;
        sinceTap = 0;
      }
    } else {
      x += vx * dt; // knocked back, sliding to a stop
      vx *= 0.9;
    }
    vy = Math.min(VMAX, vy + GRAVITY * dt);
    y = Math.min(ground, y + vy * dt);
    if (y === ground) vy = 0;
    sinceTap += dt;
    tilt = crash
      ? Math.min(90, tilt + 600 * dt) // nose-dive after the hit
      : vy < 0
        ? -22
        : clamp(-22 + vy * 0.25, -22, 70);
    const wing = crash ? 30 : sinceTap < 0.18 ? -50 + (sinceTap / 0.18) * 60 : 10;
    frames.push({ t: T.flyStart + t, x, y, tilt, wing });

    if (crash) continue;
    pillars.forEach((p, i) => {
      if (x + BIRD.beak > p.x && x - BIRD.tail < p.x + PW) {
        const top = p.gapTop * PITCH;
        const bot = top + GAP_ROWS * PITCH - GAP;
        const clearance = Math.min(y - BIRD.half - top, bot - (y + BIRD.half));
        if (clearance < 0 && i === crashAt) {
          crash = { t: T.flyStart + t, x, y, pillar: i };
          vx = -45;
          vy = mistake === "flap" ? 40 : -110; // bounce off the pipe
        } else {
          minClear = Math.min(minClear, clearance);
        }
      }
    });
  }

  const clearTimes = pillars.map((p) => T.flyStart + (p.x + PW + BIRD.tail - X0) / SPEED);
  return { frames, minClear, crash, clearTimes };
}

// ---- colours ---------------------------------------------------------------

/** Resolve one palette with overrides; `bar` follows levels[4] unless pipe is set. */
function resolvePalette(base, overrides) {
  const merged = mergeColorOverrides(base, overrides ?? null);
  return {
    ...merged,
    bar: overrides?.pipe ? merged.pipe : merged.levels[4],
    // the GAME OVER card dims the scene with the background colour
    overlay: merged.background === "transparent" ? base.background : merged.background,
  };
}

function paletteCss(c, p) {
  return [
    `.${p}bg{fill:${c.background}}`,
    c.levels.map((col, i) => `.${p}l${i}{fill:${col}}`).join(""),
    `.${p}bar{fill:${c.bar}}.${p}tx{fill:${c.text}}.${p}ov{fill:${c.overlay}}.${p}go{fill:${c.birdBody}}`,
    `.${p}bt{fill:${c.birdTail}}.${p}bw{fill:${c.birdWing}}.${p}bb{fill:${c.birdBody}}.${p}bl{fill:${c.birdBelly}}`,
    `.${p}bk{fill:${c.birdBeak}}.${p}be{fill:${c.birdEye}}.${p}bi{fill:${c.birdGlint}}`,
  ].join("\n");
}

// ---- generator ------------------------------------------------------------

/**
 * columns: array of week columns, each an array of 7 levels (0-4, a count, a
 * GitHub level name, or null for "no day").
 *
 * options:
 *   theme       green (default, alias dark) | ocean | ember | violet | sakura |
 *               mono | light | auto
 *   colors      { bird, pipe, background, levels } overrides; for "auto" also
 *               { dark: {...}, light: {...} }. `pipe` colours the score bar.
 *   crashEvery  one pass in N ends in a crash (default 15, 0 = never)
 *   seed        number; defaults to a hash of the data
 *   idPrefix    prefix for CSS classes and ids (default "fg-<theme>-")
 */
export function generateGameSvg(columns, options = {}) {
  const theme = options.theme ?? "dark";
  if (!GAME_THEMES.includes(theme)) {
    throw new Error(`Unknown theme "${theme}". Valid themes are: ${GAME_THEMES.join(", ")}.`);
  }
  const crashEvery = options.crashEvery ?? 15;
  if (!Number.isInteger(crashEvery) || crashEvery < 0 || crashEvery > MAX_CRASH_EVERY) {
    throw new Error(`crashEvery must be an integer from 0 to ${MAX_CRASH_EVERY}, got ${JSON.stringify(crashEvery)}.`);
  }
  const p = options.idPrefix ?? `fg-${theme}-`;
  if (typeof p !== "string" || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(p)) {
    throw new Error(`idPrefix must start with a letter and contain only letters, digits, "-" or "_".`);
  }

  // ---- colours ----
  const isAuto = theme === "auto";
  const ov = options.colors ?? null;
  const pick = (variant) => (ov?.[variant] ? { ...ov, ...ov[variant] } : ov);
  const main = resolvePalette(PALETTES[isAuto ? "dark" : theme], isAuto ? pick("dark") : ov);
  const lightAuto = isAuto ? resolvePalette(PALETTES.light, pick("light")) : null;
  const drawBg = !(main.background === "transparent" && (!lightAuto || lightAuto.background === "transparent"));

  // ---- data ----
  let cols = normalizeColumns(columns, ROWS);
  if (cols.length === 0) cols = Array.from({ length: 52 }, () => Array(ROWS).fill(1));
  const numCols = cols.length;
  const W = numCols * PITCH - GAP;
  const rand = mulberry32(options.seed ?? hashColumns(cols) ^ 1809);
  const rin = (lo, hi) => lo + rand() * (hi - lo);

  const timing = passTiming(W);
  const { x1, flyEnd, reform, pass: PASS } = timing;
  const passes = PATTERNS.map((_, i) => buildPillars(numCols, i));
  const P = passes.length;
  const TOTAL = Number((PASS * P).toFixed(3));
  const sims = passes.map((pillars) => simulateFlight(pillars, timing));

  // ---- cells and their pillar slots ----
  const cells = [];
  cols.forEach((col, c) =>
    col.forEach((lvl, r) => {
      if (lvl != null) cells.push({ c, r, lvl, x: c * PITCH, y: r * PITCH });
    })
  );
  const assignments = passes.map((pillars) => {
    const map = new Map(); // cell index -> slot
    const used = new Set();
    for (const pl of pillars) {
      for (let j = 0; j < PILLAR_W; j++) {
        for (let r = 0; r < ROWS; r++) {
          if (r >= pl.gapTop && r < pl.gapTop + GAP_ROWS) continue;
          const slot = { pillar: pl, r, x: pl.x + j * PITCH, y: r * PITCH };
          // nearest free block, preferring busier days
          let best = -1;
          let bestScore = Infinity;
          cells.forEach((cell, i) => {
            if (used.has(i)) return;
            const score =
              Math.hypot(cell.x - slot.x, cell.y - slot.y) + (cell.lvl === 0 ? 120 : (4 - cell.lvl) * 6);
            if (score < bestScore) {
              bestScore = score;
              best = i;
            }
          });
          if (best < 0) continue; // fewer blocks than slots: leave a hole
          used.add(best);
          map.set(best, slot);
        }
      }
    }
    return map;
  });

  // ---- per-cell animation ----
  const SPLINE = { lin: "0 0 1 1", out: "0.2 0.7 0.3 1", in: "0.6 0 0.9 0.4", inout: "0.55 0 0.25 1" };
  const cellTrack = (cell, i) => {
    const fr = [];
    const push = (t, st, ease = "lin") => fr.push({ t, ...st, ease });
    const home = { dx: 0, dy: 0, rot: 0, op: 1 };
    for (let q = 0; q < P; q++) {
      const b = q * PASS;
      const slot = assignments[q].get(i);
      const breakAt = b + T.breakStart + (cell.c / numCols) * T.wobble;
      const scat = { dx: rin(-10, 10), dy: rin(-8, 16), rot: rin(-45, 45), op: 0.85 };
      push(b, home);
      push(breakAt, home);
      push(breakAt + T.scatter, scat, "out");
      const order = slot ? slot.x / W : cell.c / numCols;
      const formAt = Math.max(b + T.formStart + order * T.formSpread, breakAt + T.scatter + 0.05);
      push(formAt, scat);
      if (slot) {
        const there = { dx: slot.x - cell.x, dy: slot.y - cell.y, rot: 0, op: 1 };
        push(formAt + T.formMove, there, "inout");
        // stand a moment after the bird clears it, then fall; always finish
        // before the grid reforms (the last pillar is closest to that limit)
        const cleared = T.flyStart + (slot.pillar.x + PW + BIRD.tail + 6 - X0) / SPEED;
        const crumbleAt = b + Math.min(cleared + T.linger + (ROWS - slot.r) * 0.02, reform - T.crumble - 0.07);
        push(crumbleAt, there);
        push(
          crumbleAt + T.crumble,
          { dx: there.dx + rin(-8, 8), dy: there.dy + rin(30, 50), rot: rin(-60, 60), op: 0 },
          "in"
        );
        push(b + reform, { ...home, op: 0 });
      } else {
        push(formAt + T.formMove, { ...home, op: DIM }, "inout");
        push(b + reform, { ...home, op: DIM });
      }
      push(b + reform + T.reformDur, home, "out");
    }
    push(TOTAL, home);
    return fr;
  };

  const cellAnim = (fr) => {
    const xy = (x) => {
      const dx = f(x.dx, 1);
      const dy = f(x.dy, 1);
      return dx === "0" && dy === "0" ? "0" : `${dx} ${dy}`;
    };
    const move = timeline(fr.map((x) => ({ t: x.t, v: xy(x) })), TOTAL);
    if (move.frames.length !== fr.length) throw new Error("flapy game: cell frames collapsed");
    const splines = fr.slice(1).map((x) => SPLINE[x.ease]).join(";");
    const common = `calcMode="spline" keySplines="${splines}" ${animAttrs(move, TOTAL)}`;
    return (
      `<animateTransform attributeName="transform" type="translate" values="${move.values}" ${common}/>` +
      `<animateTransform attributeName="transform" type="rotate" additive="sum" values="${fr.map((x) => f(x.rot, 0)).join(";")}" ${common}/>` +
      `<animate attributeName="opacity" values="${fr.map((x) => f(x.op, 2)).join(";")}" ${common}/>`
    );
  };

  // Each block is drawn centred on its own origin so it spins in place.
  const cellSvg = cells
    .map((cell, i) => {
      const cx = f(cell.x + CELL / 2, 1);
      const cy = f(cell.y + CELL / 2, 1);
      return `<g transform="translate(${cx} ${cy})"><g><use href="#${p}c${cell.lvl}"/>${cellAnim(cellTrack(cell, i))}</g></g>`;
    })
    .join("\n");

  // ---- crash schedule ----
  // Each block of `crashEvery` passes holds exactly one crash, at a random
  // pass, pillar and mistake. Several blocks are baked in for variety, and
  // the whole cycle is a whole number of pattern loops so both stay in step.
  const pillarCount = passes[0].length;
  const crashOn = crashEvery > 0 && pillarCount > 0;
  let blocks = CRASH_BLOCKS_MIN;
  while ((crashEvery * blocks) % P !== 0) blocks++;
  const LONG = crashOn ? Number((PASS * crashEvery * blocks).toFixed(3)) : TOTAL;
  const crashes = [];
  if (crashOn) {
    for (let j = 0; j < blocks; j++) {
      const n = j * crashEvery + Math.floor(rand() * crashEvery);
      const pillars = passes[n % P];
      const k = Math.floor(rand() * pillars.length);
      const ways = [];
      if (pillars[k].gapTop < MAX_TOP) ways.push("drop"); // there is a lower pipe
      if (pillars[k].gapTop > 0) ways.push("flap"); // there is an upper pipe
      const mistake = ways[Math.floor(rand() * ways.length)];
      const sim = simulateFlight(pillars, timing, k, mistake);
      if (!sim.crash || sim.crash.pillar !== k) {
        throw new Error(`flapy game: crash simulation missed pillar ${k}`);
      }
      crashes.push({ n, b: n * PASS, sim, score: k });
    }
  }
  // opacity steps over the long cycle: shown except in crash passes, or the reverse
  const crashVisibility = (onlyInCrash, list = crashes) => {
    if (!crashOn) return "";
    const steps = [[0, onlyInCrash ? 0 : 1]];
    for (const e of list) steps.push([e.b, onlyInCrash ? 1 : 0], [e.b + PASS, onlyInCrash ? 0 : 1]);
    return stepOpacity(steps, LONG);
  };

  // ---- bird ----
  const birdSvg = (bf, dur) => {
    const pos = timeline(bf.map((x) => ({ t: x.t, v: `${f(x.x, 1)},${f(x.y, 1)}` })), dur);
    if (pos.frames.length !== bf.length) throw new Error("flapy game: bird frames collapsed");
    const a = animAttrs(pos, dur);
    return `<g><animateTransform attributeName="transform" type="translate" values="${pos.values}" ${a}/>
<g><animateTransform attributeName="transform" type="rotate" values="${bf.map((x) => f(x.tilt, 0)).join(";")}" ${a}/>
<polygon points="-8.4,0 -15,-3.3 -15,3.3" class="${p}bt"/>
<ellipse rx="9.35" ry="7.29" class="${p}bb"/>
<ellipse cx="0.47" cy="2.8" rx="6.08" ry="3.93" class="${p}bl"/>
<path d="M -0.94 0 Q 0.94 -8.42 -6.54 -7.48 Q -4.68 -0.94 -0.94 0 Z" class="${p}bw"><animateTransform attributeName="transform" type="rotate" values="${bf.map((x) => `${f(x.wing, 0)} -0.94 0`).join(";")}" ${a}/></path>
<polygon points="7.95,-1.12 12.62,0 7.95,1.68" class="${p}bk"/>
<circle cx="4.21" cy="-2.06" r="1.59" class="${p}be"/>
<circle cx="4.68" cy="-2.52" r="0.47" class="${p}bi"/>
</g></g>`;
  };
  const offscreen = (t, y) => ({ t, x: X0, y, tilt: 0, wing: 10 });
  const flightFrames = (sim, b, out, exitRight) => {
    out.push(offscreen(b, sim.frames[0].y));
    for (let k = 0; k < sim.frames.length; k += 2) out.push({ ...sim.frames[k], t: b + sim.frames[k].t });
    const last = sim.frames[sim.frames.length - 1];
    if (out[out.length - 1].t < b + last.t) out.push({ ...last, t: b + last.t });
    out.push({ ...last, x: exitRight ? x1 : last.x, t: b + PASS - 0.01 });
  };
  const normalBird = [];
  sims.forEach((sim, q) => flightFrames(sim, q * PASS, normalBird, true));
  normalBird.push(offscreen(TOTAL, sims[0].frames[0].y));
  let birdLayer = `<g>${crashVisibility(false)}${birdSvg(normalBird, TOTAL)}</g>`;
  if (crashOn) {
    const crashBird = [];
    // the first crash may be in pass 0, which already starts with the bird off-screen
    if (crashes[0].b > 0) crashBird.push(offscreen(0, H / 2));
    crashes.forEach((e, j) => {
      flightFrames(e.sim, e.b, crashBird, false);
      // park off-screen until the next crash, unless it starts right away
      const end = e.b + PASS;
      const nextStart = crashes[j + 1]?.b ?? LONG;
      if (end < nextStart - 1e-9) crashBird.push(offscreen(end, H / 2));
    });
    crashBird.push(offscreen(LONG, H / 2));
    birdLayer += `\n<g opacity="0">${crashVisibility(true)}${birdSvg(crashBird, LONG)}</g>`;
  }

  // ---- HUD: score + finishing bar ----
  const showHud = W >= 60;
  const SH = showHud ? H + HUD : H;
  const showLabel = W >= 200;
  const scoreX = showLabel ? 62 : 14;
  const BX = scoreX + 12;
  const BW = W - BX - 22;
  const showBar = BW >= 20;
  const BY = H + 10;
  const maxScore = pillarCount;

  // one <text> per score value, each shown only while the score equals it
  const scoreSvg = (events, dur) =>
    Array.from({ length: maxScore + 1 }, (_, v) => {
      const steps = events.map((e) => [e.t, e.v === v ? 1 : 0]);
      return `<text x="${scoreX}" y="${H + 16}" text-anchor="end" class="${p}tx ${p}sc" opacity="0">${v}${stepOpacity(steps, dur)}</text>`;
    }).join("");
  const barSvg = (points, dur) =>
    showBar
      ? `<rect x="${BX}" y="${BY}" width="0" height="5" rx="2.5" class="${p}bar">${linearAttr("width", points.map(([t, w]) => [t, f(w, 1)]), dur)}</rect>`
      : "";
  const flag = (x) => {
    let out = `<rect x="${x}" y="${H + 4}" width="1.2" height="14" class="${p}tx"/>`;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 4; c++) {
        out += `<rect x="${f(x + 1.2 + c * 2.5, 1)}" y="${f(H + 4 + r * 2.5, 1)}" width="2.5" height="2.5" class="${(r + c) % 2 ? `${p}l0` : `${p}tx`}"/>`;
      }
    }
    return out;
  };

  let hudLayer = "";
  if (showHud) {
    const scoreEvents = [];
    const fill = [];
    sims.forEach((sim, q) => {
      const b = q * PASS;
      scoreEvents.push({ t: b, v: 0 });
      sim.clearTimes.forEach((ct, i) => scoreEvents.push({ t: b + ct, v: i + 1 }));
      fill.push([b, 0], [b + T.flyStart, 0], [b + flyEnd, BW], [b + reform, BW], [b + reform + T.reformDur, 0]);
    });
    fill.push([TOTAL, 0]);
    hudLayer =
      (showLabel ? `<text x="0" y="${H + 16}" class="${p}tx ${p}lb">SCORE</text>` : "") +
      (showBar ? `<rect x="${BX}" y="${BY}" width="${BW}" height="5" rx="2.5" class="${p}l0"/>${flag(BX + BW + 6)}` : "") +
      `\n<g>${crashVisibility(false)}${scoreSvg(scoreEvents, TOTAL)}${barSvg(fill, TOTAL)}</g>`;
  }

  // ---- crash layers: frozen HUD, hit flash, GAME OVER card ----
  const goSize = clamp(Math.round(W / 9), 8, 26);
  const subSize = clamp(Math.round(goSize * 0.46), 6, 12);
  const crashLayers = crashes
    .map((e) => {
      const { b, sim } = e;
      const tc = b + sim.crash.t;
      let hud = "";
      if (showHud) {
        const events = [{ t: 0, v: -1 }, { t: b, v: 0 }];
        sim.clearTimes.forEach((ct, i) => {
          if (b + ct < tc) events.push({ t: b + ct, v: i + 1 });
        });
        events.push({ t: b + PASS, v: -1 });
        const prog = BW * clamp((sim.crash.x - X0) / (x1 - X0), 0, 1);
        const bar = [[0, 0], [b + T.flyStart, 0], [tc, prog], [b + PASS - 0.01, prog], [b + PASS, 0], [LONG, 0]];
        hud = `\n<g opacity="0">${crashVisibility(true, [e])}${scoreSvg(events, LONG)}${barSvg(bar, LONG)}</g>`;
      }
      const ramp = (pts) => linearAttr("opacity", pts, LONG);
      const cardIn = Math.min(tc + 0.7, b + reform - 0.6);
      const flash = ramp([[0, 0], [tc, 0], [tc + 0.05, 0.25], [tc + 0.3, 0], [LONG, 0]]);
      const card = ramp([[0, 0], [cardIn, 0], [cardIn + 0.3, 1], [b + reform, 1], [b + reform + 0.4, 0], [LONG, 0]]);
      return `${hud}
<rect width="${W}" height="${SH}" fill="#ffffff" opacity="0">${flash}</rect>
<g opacity="0">${card}<rect width="${W}" height="${SH}" class="${p}ov" opacity="0.8"/>
<text x="${f(W / 2, 1)}" y="${f(H / 2 + 2, 1)}" text-anchor="middle" class="${p}go">GAME OVER</text>
<text x="${f(W / 2, 1)}" y="${f(H / 2 + 2 + goSize * 0.8, 1)}" text-anchor="middle" class="${p}tx ${p}sub">score ${e.score}</text></g>`;
    })
    .join("");

  // ---- assemble ----
  const css = [
    paletteCss(main, p),
    lightAuto ? `@media (prefers-color-scheme: light){\n${paletteCss(lightAuto, p)}\n}` : "",
    `.${p}lb{font:700 10px ${MONO};letter-spacing:1px;opacity:.7}`,
    `.${p}sc{font:700 13px ${MONO}}`,
    `.${p}go{font:800 ${goSize}px ${MONO};letter-spacing:${f(goSize / 9, 1)}px}`,
    `.${p}sub{font:600 ${subSize}px ${MONO};opacity:.85}`,
  ]
    .filter(Boolean)
    .join("\n");
  const defs = [0, 1, 2, 3, 4]
    .map((l) => `<rect id="${p}c${l}" x="${-CELL / 2}" y="${-CELL / 2}" width="${CELL}" height="${CELL}" rx="2.5" class="${p}l${l}"/>`)
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${SH}" viewBox="0 0 ${W} ${SH}" role="img" aria-label="GitHub contribution graph played as Flappy Bird">
<style>
${css}
</style>
<defs>${defs}</defs>${drawBg ? `\n<rect width="${W}" height="${SH}" class="${p}bg"/>` : ""}
${cellSvg}
${hudLayer}
${birdLayer}${crashLayers}
</svg>
`;
}
