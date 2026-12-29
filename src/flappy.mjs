// Flappy contribution graph generator.
//
// Layout (matches preview.html):
//   - Contribution grid, 11px cells on a 14px pitch, dark GitHub palette.
//   - A pipe every `pipeEvery` columns (default 4), with a 2-3 row gap.
//   - A bird flies left -> right through the gaps (cosine-eased between gaps).
//   - When the bird reaches a column / pipe, it tumbles down and fades out.

import { mergeColorOverrides } from "./colors.mjs";

const DEFAULTS = {
  rows: 7,
  cellSize: 11,
  cellGap: 3,

  duration: 14, // seconds for one full flight
  pipeEvery: 4, // a pipe every N columns (needs room for the bird to swoop)
  pipeOffset: 1, // first pipe column index
  gapRows: 3, // height of the pipe gap, in rows
  fallDuration: 0.6, // seconds a cell group takes to tumble away
  seed: 1809, // deterministic randomness => stable daily diffs

  // Pole sets. Each pass of the bird (`duration` seconds) uses the next set,
  // then it loops back to the first. Within a set, `patterns` are cycled
  // `patternLength` poles at a time.
  // Pattern names: "wave", "stairs", "stairsDown", "zigzag", "hump", "random"
  sets: [
    { patterns: ["wave", "stairs", "zigzag"], patternLength: 5, gapRows: 3 },
    { patterns: ["stairsDown", "hump", "wave"], patternLength: 5, gapRows: 3 },
    { patterns: ["random", "zigzag", "stairs"], patternLength: 5, gapRows: 2 },
  ],
};

const THEMES = {
  dark: {
    background: "#15181d",
    levels: ["#1c2127", "#063424", "#0b472a", "#176c34", "#04c449"],
    pipe: "#3ddc6b",

    birdTail: "#c9790a",
    birdBody: "#f5a623",
    birdBelly: "#ffe0a3",
    birdWing: "#c9790a",
    birdBeak: "#e8521d",
    birdEye: "#1a1a1a",
    birdGlint: "#ffffff",
  },
  light: {
    background: "#ffffff",
    levels: ["#ebedf0", "#9be9a8", "#40c463", "#30a14e", "#216e39"],
    pipe: "#8250df",

    birdTail: "#b35900",
    birdBody: "#e8912d",
    birdBelly: "#ffd699",
    birdWing: "#b35900",
    birdBeak: "#cf3d0e",
    birdEye: "#24292f",
    birdGlint: "#ffffff",
  },
};

const VALID_THEMES = ["dark", "light", "auto"];

// Gap position (top row) for pipe number k within a pattern segment.
const PATTERNS = {
  // smooth up/down sine
  wave: (k, max) => Math.round((max / 2) * (1 + Math.sin(k * 0.95))),
  // climbs one row at a time to the top, then descends
  stairs: (k, max) => {
    const period = max * 2;
    const m = k % period;
    return m <= max ? m : period - m;
  },
  // same as stairs but starts at the bottom
  stairsDown: (k, max) => max - PATTERNS.stairs(k, max),
  // jumps between top and bottom
  zigzag: (k, max) => (k % 2 === 0 ? 0 : max),
  // stays low, bumps up in the middle, back low
  hump: (k, max) => (k === 2 || k === 3 ? 0 : max),
};

const LEVEL_NAMES = {
  NONE: 0,
  FIRST_QUARTILE: 1,
  SECOND_QUARTILE: 2,
  THIRD_QUARTILE: 3,
  FOURTH_QUARTILE: 4,
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const f = (n, d = 2) => Number(n.toFixed(d)).toString();

/** Small deterministic PRNG so output only changes when the data does. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Convert a contribution value (0-4, count, or GitHub level name) to 0-4. */
function getLevel(value) {
  if (typeof value === "string") {
    if (value in LEVEL_NAMES) return LEVEL_NAMES[value];
    value = Number(value);
  }
  return typeof value === "number" && Number.isFinite(value)
    ? clamp(Math.round(value), 0, 4)
    : 0;
}

/**
 * columns: array of columns, each an array of `rows` entries.
 * An entry of null/undefined means "no cell" (e.g. days that don't exist yet).
 */
export function normalizeColumns(columns, rows) {
  if (!Array.isArray(columns)) return [];
  return columns.map((col) =>
    Array.from({ length: rows }, (_, r) =>
      Array.isArray(col) && col[r] != null ? getLevel(col[r]) : null
    )
  );
}

// ---- rendering helpers that use CSS classes for auto mode ----

// For dark/light: inline fill. For auto: CSS class referencing a custom property.
const rect = (x, y, size, fill, lvlClass) =>
  lvlClass
    ? `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="2.5" class="${lvlClass}"/>`
    : `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="2.5" fill="${fill}"/>`;

const pipeRect = (x, y, size, fill, stroke, lvlClass, pipeClass) =>
  pipeClass
    ? `<rect x="${x + 1.5}" y="${y + 1.5}" width="${size - 3}" height="${size - 3}" rx="2" class="${lvlClass} ${pipeClass}"/>`
    : `<rect x="${x + 1.5}" y="${y + 1.5}" width="${size - 3}" height="${size - 3}" rx="2" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`;

// Bird extents from its centre (px): beak, tail, and body half-width.
const BIRD = { beak: 13, tail: 15, body: 9.4 };

const EPS = 0.0001; // keyTime width of an instant "reset" between passes

/**
 * One group of cells animated across the whole multi-pass timeline.
 *
 * `passes` has one entry per pass (set):
 *   null              -> group is hidden during that pass
 *   {start, end, ...} -> group is visible, tumbles away between start..end
 *                        (fractions of that single pass) and resets at the
 *                        beginning of the next pass.
 */
function tumbleGroup({ cells, pivotX, pivotY, passes, dur }) {
  const P = passes.length;
  const frames = []; // {t, dx, dy, rot, op}
  const push = (t, st) => frames.push({ t: clamp(t, 0, 1), ...st });
  const rest = { dx: 0, dy: 0, rot: 0, op: 1 };
  const hidden = { dx: 0, dy: 0, rot: 0, op: 0 };

  passes.forEach((ps, p) => {
    const t0 = p / P;
    const t1 = (p + 1) / P;
    if (!ps) {
      push(t0, hidden);
      push(p < P - 1 ? t1 - EPS : t1, hidden);
      return;
    }
    const gone = { dx: ps.dx, dy: ps.dy, rot: ps.rot, op: 0 };
    push(t0, rest);
    push(t0 + ps.start / P, rest);
    push(t0 + ps.end / P, gone);
    push(p < P - 1 ? t1 - EPS : t1, gone);
  });

  const kt = frames.map((fr) => f(fr.t, 5)).join(";");
  const tr = frames.map((fr) => `${f(fr.dx, 1)} ${f(fr.dy, 1)}`).join(";");
  const ro = frames
    .map((fr) => `${f(fr.rot, 1)} ${f(pivotX, 1)} ${f(pivotY, 1)}`)
    .join(";");
  const op = frames.map((fr) => fr.op).join(";");
  const total = dur * P;

  return `
    <g>
      ${cells}
      <animateTransform attributeName="transform" type="translate" additive="sum"
        values="${tr}" keyTimes="${kt}" dur="${total}s" repeatCount="indefinite"/>
      <animateTransform attributeName="transform" type="rotate" additive="sum"
        values="${ro}" keyTimes="${kt}" dur="${total}s" repeatCount="indefinite"/>
      <animate attributeName="opacity" values="${op}"
        keyTimes="${kt}" dur="${total}s" repeatCount="indefinite"/>
    </g>`;
}

/** The bird, drawn around (0,0), facing right. Wing flaps on its own. */
function renderBird(pathValues, tiltValues, keyTimes, dur, colors, prefix) {
  const birdMarkup = prefix
    ? `<polygon points="-8.4,0 -15,-3.3 -15,3.3" class="${prefix}bird-tail"/>
        <ellipse cx="0" cy="0" rx="9.35" ry="7.29" class="${prefix}bird-body"/>
        <ellipse cx="0.47" cy="2.8" rx="6.08" ry="3.93" class="${prefix}bird-belly"/>
        <path d="M -0.94 0 Q 0.94 -8.42 -6.54 -7.48 Q -4.68 -0.94 -0.94 0 Z" class="${prefix}bird-wing">
          <animateTransform attributeName="transform" type="rotate"
            values="10 -0.94 0;-50 -0.94 0;10 -0.94 0" dur="0.35s" repeatCount="indefinite"/>
        </path>
        <polygon points="7.95,-1.12 12.62,0 7.95,1.68" class="${prefix}bird-beak"/>
        <circle cx="4.21" cy="-2.06" r="1.59" class="${prefix}bird-eye"/>
        <circle cx="4.68" cy="-2.52" r="0.47" class="${prefix}bird-glint"/>`
    : `<polygon points="-8.4,0 -15,-3.3 -15,3.3" fill="${colors.birdTail}"/>
        <ellipse cx="0" cy="0" rx="9.35" ry="7.29" fill="${colors.birdBody}"/>
        <ellipse cx="0.47" cy="2.8" rx="6.08" ry="3.93" fill="${colors.birdBelly}"/>
        <path d="M -0.94 0 Q 0.94 -8.42 -6.54 -7.48 Q -4.68 -0.94 -0.94 0 Z" fill="${colors.birdWing}">
          <animateTransform attributeName="transform" type="rotate"
            values="10 -0.94 0;-50 -0.94 0;10 -0.94 0" dur="0.35s" repeatCount="indefinite"/>
        </path>
        <polygon points="7.95,-1.12 12.62,0 7.95,1.68" fill="${colors.birdBeak}"/>
        <circle cx="4.21" cy="-2.06" r="1.59" fill="${colors.birdEye}"/>
        <circle cx="4.68" cy="-2.52" r="0.47" fill="${colors.birdGlint}"/>`;

  return `
    <g>
      <animateTransform attributeName="transform" type="translate"
        values="${pathValues}"
        keyTimes="${keyTimes}" dur="${dur}s"
        repeatCount="indefinite" calcMode="linear"/>
      <g>
        <animateTransform attributeName="transform" type="rotate"
          values="${tiltValues}"
          keyTimes="${keyTimes}" dur="${dur}s"
          repeatCount="indefinite" calcMode="linear"/>
        ${birdMarkup}
      </g>
    </g>`;
}

/**
 * Build the <style> block for "auto" theme (prefers-color-scheme media query).
 */
function buildAutoStyle(dark, light, prefix) {
  const p = prefix;
  // CSS custom properties set on :root inside the SVG.
  const varBlock = (t) => `
      --${p}bg: ${t.background};
      --${p}l0: ${t.levels[0]}; --${p}l1: ${t.levels[1]}; --${p}l2: ${t.levels[2]}; --${p}l3: ${t.levels[3]}; --${p}l4: ${t.levels[4]};
      --${p}pipe: ${t.pipe};
      --${p}bird-tail: ${t.birdTail}; --${p}bird-body: ${t.birdBody}; --${p}bird-belly: ${t.birdBelly};
      --${p}bird-wing: ${t.birdWing}; --${p}bird-beak: ${t.birdBeak}; --${p}bird-eye: ${t.birdEye}; --${p}bird-glint: ${t.birdGlint};`;

  return `<style>
    :root {${varBlock(dark)}
    }
    @media (prefers-color-scheme: light) {
      :root {${varBlock(light)}
      }
    }
    .${p}bg { fill: var(--${p}bg); }
    .${p}l0 { fill: var(--${p}l0); } .${p}l1 { fill: var(--${p}l1); } .${p}l2 { fill: var(--${p}l2); } .${p}l3 { fill: var(--${p}l3); } .${p}l4 { fill: var(--${p}l4); }
    .${p}pipe-stroke { stroke: var(--${p}pipe); stroke-width: 1.5; }
    .${p}bird-tail { fill: var(--${p}bird-tail); } .${p}bird-body { fill: var(--${p}bird-body); }
    .${p}bird-belly { fill: var(--${p}bird-belly); } .${p}bird-wing { fill: var(--${p}bird-wing); }
    .${p}bird-beak { fill: var(--${p}bird-beak); } .${p}bird-eye { fill: var(--${p}bird-eye); }
    .${p}bird-glint { fill: var(--${p}bird-glint); }
  </style>`;
}

export function generateFlappySvg(columns, userOptions = {}) {
  const o = { ...DEFAULTS, ...userOptions };
  const theme = o.theme ?? "dark";

  if (!VALID_THEMES.includes(theme)) {
    throw new Error(
      `Unknown theme "${theme}". Valid themes are: ${VALID_THEMES.join(", ")}.`
    );
  }

  const isAuto = theme === "auto";
  const baseColors = isAuto ? THEMES.dark : THEMES[theme];
  // Apply color overrides if provided
  const colors = o.colors ? mergeColorOverrides(baseColors, o.colors) : baseColors;
  // idPrefix namespaces all CSS class names so multiple SVGs in one document
  // never collide. Defaults to "flapy-<theme>-" when a theme is set.
  const idPrefix = o.idPrefix ?? `flapy-${theme}-`;

  const { rows, cellSize, cellGap } = o;
  const pitch = cellSize + cellGap;
  const dur = o.duration; // seconds per pass
  const sets = o.sets?.length ? o.sets : [{ patterns: ["random"] }];
  const P = sets.length;

  let cols = normalizeColumns(columns, rows);
  if (cols.length === 0) {
    cols = Array.from({ length: 52 }, () => Array(rows).fill(1));
  }

  const width = cols.length * pitch - cellGap;
  const height = rows * pitch - cellGap;
  // The bird starts just off-screen and keeps flying past the last column,
  // so every column has time to finish tumbling before the pass ends.
  const x0 = -BIRD.tail - 2;
  const travel = width - x0 + 60; // distance the bird flies per pass
  const centerY = (row) => row * pitch + cellSize / 2;
  const rand = mulberry32(o.seed);
  const randIn = (lo, hi) => lo + rand() * (hi - lo);

  // Random tumble parameters for one pass of one group.
  const tumble = (startX) => {
    const start = clamp((startX - x0) / travel, 0, 1);
    return {
      start,
      end: Math.min(start + o.fallDuration / dur, 1 - 2 * EPS * P),
      dx: randIn(-9, 9),
      dy: randIn(27, 44),
      rot: randIn(-20, 20),
    };
  };

  // ---- build the pipes of every set --------------------------------------
  const setPipes = sets.map((set) => {
    const gapRows = clamp(Math.round(set.gapRows ?? o.gapRows), 1, rows - 1);
    const patterns = set.patterns?.length ? set.patterns : ["random"];
    const len = set.patternLength ?? 5;
    const maxTop = rows - gapRows;
    const pipes = [];
    let gapTop = Math.floor(maxTop / 2);
    let n = 0;
    for (let i = o.pipeOffset; i * pitch < width; i += o.pipeEvery, n++) {
      const name = patterns[Math.floor(n / len) % patterns.length];
      const k = n % len;
      gapTop =
        PATTERNS[name]
          ? clamp(PATTERNS[name](k, maxTop), 0, maxTop)
          : clamp(gapTop + Math.round(randIn(-2, 2)), 0, maxTop);
      pipes.push({ x: i * pitch, col: i, gapTop });
    }
    return { gapRows, pipes };
  });

  // Helper: level class name for auto mode (prefixed)
  const lvlClass = (lvl) => (isAuto ? `${idPrefix}l${lvl}` : null);
  const pipeClass = isAuto ? `${idPrefix}pipe-stroke` : null;

  // ---- base grid: tumbles in every pass ----------------------------------
  const base = cols
    .map((col, i) => {
      const x = i * pitch;
      const cells = col
        .map((lvl, r) =>
          lvl == null ? "" : rect(x, r * pitch, cellSize, colors.levels[lvl], lvlClass(lvl))
        )
        .join("");
      if (!cells) return "";
      return tumbleGroup({
        cells,
        pivotX: x + cellSize / 2,
        pivotY: height / 2,
        passes: sets.map(() => tumble(x + cellSize)),
        dur,
      });
    })
    .join("");

  // ---- pipes: each only visible during its own set's pass ----------------
  const pipeSvg = setPipes
    .map(({ gapRows, pipes }, setIndex) =>
      pipes
        .map((p) => {
          const cells = Array.from({ length: rows }, (_, r) =>
            r >= p.gapTop && r < p.gapTop + gapRows
              ? ""
              : pipeRect(
                  p.x,
                  r * pitch,
                  cellSize,
                  colors.levels[cols[p.col]?.[r] ?? 0],
                  colors.pipe,
                  lvlClass(cols[p.col]?.[r] ?? 0),
                  pipeClass
                )
          ).join("");
          return tumbleGroup({
            cells,
            pivotX: p.x + cellSize / 2,
            pivotY: height / 2 + 1.5,
            passes: sets.map((_, q) => (q === setIndex ? tumble(p.x + 4) : null)),
            dur,
          });
        })
        .join("")
    )
    .join("");

  // ---- bird: holds level while crossing a pipe, swoops in between -------
  // Inside a pipe's "zone" the bird flies dead level at the gap centre, so its
  // body never touches a pipe. Between zones it eases (and tilts) smoothly.
  const stepsPerPass = Math.max(2, Math.round(travel / 2));
  const vals = [];
  const tilts = [];
  const kts = [];
  setPipes.forEach(({ gapRows, pipes }, q) => {
    const gapCenter = (p) => p.gapTop * pitch + (gapRows * pitch - cellGap) / 2;
    const zones = pipes.map((p) => ({
      from: p.x - BIRD.beak,
      to: p.x + cellSize + BIRD.body + 1,
      y: gapCenter(p),
    }));
    const startY = zones.length ? zones[0].y : height / 2;
    const yAt = (x) => {
      if (!zones.length || x <= zones[0].from) return startY;
      for (let i = 0; i < zones.length; i++) {
        const z = zones[i];
        if (x <= z.to) return z.y; // level inside the zone
        const n = zones[i + 1];
        if (!n) return z.y;
        if (x < n.from) {
          const t = (x - z.to) / (n.from - z.to);
          return z.y + ((n.y - z.y) * (1 - Math.cos(Math.PI * t))) / 2;
        }
      }
      return zones[zones.length - 1].y;
    };
    for (let s = 0; s <= stepsPerPass; s++) {
      const x = x0 + (travel * s) / stepsPerPass;
      const y = yAt(x);
      // tilt follows the slope of the path (nose up when climbing)
      const slope = (yAt(x + 1) - yAt(x - 1)) / 2;
      const tilt = clamp(Math.atan(slope) * 0.6 * (180 / Math.PI), -25, 25);
      let t = (q + s / stepsPerPass) / P;
      // end of a pass (except the last) lands just before the next pass starts
      if (s === stepsPerPass && q < P - 1) t -= EPS;
      vals.push(`${f(x)},${f(y)}`);
      tilts.push(f(tilt, 1));
      kts.push(f(t, 5));
    }
  });

  // For auto mode, apply overrides to both dark and light palettes
  const autoColorsOverrides = o.colors ?? null;
  const autoDark = autoColorsOverrides
    ? mergeColorOverrides(THEMES.dark, autoColorsOverrides.dark ? { ...autoColorsOverrides, ...autoColorsOverrides.dark } : autoColorsOverrides)
    : THEMES.dark;
  const autoLight = autoColorsOverrides
    ? mergeColorOverrides(THEMES.light, autoColorsOverrides.light ? { ...autoColorsOverrides, ...autoColorsOverrides.light } : autoColorsOverrides)
    : THEMES.light;
  const styleBlock = isAuto ? `\n  ${buildAutoStyle(autoDark, autoLight, idPrefix)}` : "";
  const birdPrefix = isAuto ? idPrefix : null;

  const isTransparent = isAuto
    ? (autoDark.background === "transparent" && autoLight.background === "transparent")
    : colors.background === "transparent";
  const bgAttr = isAuto
    ? `class="${idPrefix}bg"`
    : isTransparent
      ? ""
      : `fill="${colors.background}"`;
  const bgRect = isTransparent
    ? ""
    : `\n  <rect width="${width}" height="${height}" ${bgAttr}/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="GitHub contribution graph played as Flappy Bird">${styleBlock}${bgRect}
  ${base}
  ${pipeSvg}
  ${renderBird(vals.join(";"), tilts.join(";"), kts.join(";"), dur * P, colors, birdPrefix)}
</svg>
`;
}
