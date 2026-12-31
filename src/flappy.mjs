// Classic mode generator.
//
// The contribution grid stays on screen the whole time; the game is played
// on top of it:
//   - Flappy-style pipes (a body plus a wider lip at the gap) slide in from
//     the top and bottom edges just before the bird reaches them and slide
//     back out once it is past. They are tinted and see-through, so the
//     contribution cells underneath stay readable.
//   - The bird glides left -> right, flying level through each gap and
//     easing between gaps.
//   - Each contribution cell the bird flies over lights up for a moment.
// Each pass (`duration` seconds) uses the next pipe set, then it loops.

import { mergeColorOverrides } from "./colors.mjs";

const DEFAULTS = {
  rows: 7,
  cellSize: 11,
  cellGap: 3,

  duration: 14, // seconds for one full flight
  pipeEvery: 6, // a pipe every N columns (room for the bird to swoop)
  pipeOffset: 2, // first pipe column index
  gapRows: 3, // height of the pipe gap, in rows
  maxStep: 2, // max gap change (rows) between neighbouring pipes
  seed: 1809, // deterministic randomness => stable daily diffs

  // Pipe sets. Each pass of the bird (`duration` seconds) uses the next set,
  // then it loops back to the first. Within a set, `patterns` are cycled
  // `patternLength` pipes at a time.
  // Pattern names: "wave", "stairs", "stairsDown", "zigzag", "hump", "random"
  sets: [
    { patterns: ["wave", "stairs", "zigzag"], patternLength: 5, gapRows: 3 },
    { patterns: ["stairsDown", "hump", "wave"], patternLength: 5, gapRows: 3 },
    { patterns: ["random", "zigzag", "stairs"], patternLength: 5, gapRows: 2 },
  ],
};

const THEMES = {
  dark: {
    background: "#0d1117", // GitHub's dark page colour, so the SVG blends in
    levels: ["#161b22", "#0e4429", "#006d32", "#26a641", "#39d353"],
    pipe: "#5b7cfa",
    // scene (used unless the background colour is overridden)
    sky: ["#070b24", "#121a45", "#2b2466"], // top, middle, horizon
    stars: 1, // 1 = twinkling stars, 0 = drifting clouds
    hillFar: "#262c6e",
    hillNear: "#171c4a",
    empty: "#ffffff", // empty-day tiles, drawn faint
    emptyOpacity: 0.055,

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
    sky: ["#6fb1f2", "#b5d8fb", "#eef6ff"],
    stars: 0,
    hillFar: "#b3dcc0",
    hillNear: "#8cc9a0",
    empty: "#ffffff",
    emptyOpacity: 0.4,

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

// Pipe geometry around the 11px cell column it stands on.
const PIPE = { body: 2, lip: 4, lipH: 6, over: 6 }; // side overhangs, lip height, edge overshoot
// Bird extents from its centre (px): beak, tail, body half-width, half-height.
const BIRD = { beak: 13, tail: 15, body: 9.4, half: 7.3 };

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const f = (n, d = 2) => {
  const s = Number(n.toFixed(d)).toString();
  return s === "-0" ? "0" : s;
};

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

/**
 * keyTimes/values for one animation from [{ t, v }] (t in seconds, 0..dur).
 * Throws on a timeline that runs backwards, because browsers silently drop
 * such animations and the element freezes.
 */
function timeline(frames, dur) {
  const digits = clamp(Math.ceil(Math.log10(dur / 0.002)), 4, 8);
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].t < frames[i - 1].t - 1e-9) {
      throw new Error(`flapy classic: keyTimes go backwards (${frames[i - 1].t} > ${frames[i].t})`);
    }
  }
  if (Math.abs(frames[0].t) > 1e-9 || Math.abs(frames[frames.length - 1].t - dur) > 1e-6) {
    throw new Error("flapy classic: timeline must span its whole duration");
  }
  return {
    keyTimes: frames.map((x) => f(clamp(x.t / dur, 0, 1), digits)).join(";"),
    values: frames.map((x) => x.v).join(";"),
  };
}

/** The bird, drawn around (0,0), facing right. Wing flaps on its own. */
function renderBird(tl, tilts, vis, dur, colors, prefix) {
  const part = (name, color) => (prefix ? `class="${prefix}bird-${name}"` : `fill="${color}"`);
  const a = `keyTimes="${tl.keyTimes}" dur="${f(dur, 3)}s" repeatCount="indefinite"`;
  return `
  <g>
    <animate attributeName="opacity" calcMode="discrete" values="${vis.values}" keyTimes="${vis.keyTimes}" dur="${f(dur, 3)}s" repeatCount="indefinite"/>
    <animateTransform attributeName="transform" type="translate" values="${tl.values}" ${a}/>
    <g>
      <animateTransform attributeName="transform" type="rotate" values="${tilts}" ${a}/>
      <polygon points="-8.4,0 -15,-3.3 -15,3.3" ${part("tail", colors.birdTail)}/>
      <ellipse cx="0" cy="0" rx="9.35" ry="7.29" ${part("body", colors.birdBody)}/>
      <ellipse cx="0.47" cy="2.8" rx="6.08" ry="3.93" ${part("belly", colors.birdBelly)}/>
      <path d="M -0.94 0 Q 0.94 -8.42 -6.54 -7.48 Q -4.68 -0.94 -0.94 0 Z" ${part("wing", colors.birdWing)}>
        <animateTransform attributeName="transform" type="rotate"
          values="10 -0.94 0;-50 -0.94 0;10 -0.94 0" dur="0.35s" repeatCount="indefinite"/>
      </path>
      <polygon points="7.95,-1.12 12.62,0 7.95,1.68" ${part("beak", colors.birdBeak)}/>
      <circle cx="4.21" cy="-2.06" r="1.59" ${part("eye", colors.birdEye)}/>
      <circle cx="4.68" cy="-2.52" r="0.47" ${part("glint", colors.birdGlint)}/>
    </g>
  </g>`;
}

/**
 * Sky gradient, stars or clouds, and two layers of rolling hills that
 * scroll left at different speeds. Every layer tiles seamlessly.
 * `c(name)` returns the fill/stop attribute for a scene colour.
 */
function renderScene(w, h, p, c, rand, showStars, showClouds) {
  const tile = (amp, base, waves, phase) => {
    const pts = [];
    for (let x = 0; x <= 2 * w; x += 6) {
      let y = base;
      waves.forEach(([k, a], i) => (y -= a * amp * (1 + Math.sin((2 * Math.PI * k * x) / w + phase[i])) / 2));
      pts.push(`${x},${f(y, 1)}`);
    }
    return `M0,${h + 1} L${pts.join(" ")} L${2 * w},${h + 1}Z`;
  };
  const roll = (secs) =>
    `<animateTransform attributeName="transform" type="translate" values="0 0;${-w} 0" dur="${secs}s" repeatCount="indefinite"/>`;
  const ph = () => [rand() * 6.28, rand() * 6.28, rand() * 6.28];
  const far = tile(h * 0.42, h, [[3, 0.6], [7, 0.3], [13, 0.1]], ph());
  const near = tile(h * 0.24, h, [[5, 0.55], [11, 0.35], [19, 0.1]], ph());

  let stars = "";
  if (showStars) {
    const n = Math.max(4, Math.round(w / 18));
    for (let i = 0; i < n; i++) {
      const x = f(rand() * w, 1), y = f(rand() * h * 0.62, 1), r = f(0.4 + rand() * 0.8, 2);
      const lo = f(0.15 + rand() * 0.25), hi = f(0.6 + rand() * 0.4);
      stars += rand() < 0.5
        ? `<circle cx="${x}" cy="${y}" r="${r}" opacity="${hi}"/>`
        : `<circle cx="${x}" cy="${y}" r="${r}" opacity="${hi}"><animate attributeName="opacity" values="${hi};${lo};${hi}" dur="${f(2 + rand() * 4, 1)}s" begin="-${f(rand() * 5, 1)}s" repeatCount="indefinite"/></circle>`;
    }
    stars = `<g fill="#ffffff" ${c.stars}>${stars}</g>`;
  }
  let clouds = "";
  if (showClouds) {
    const n = Math.max(2, Math.round(w / 140));
    let puffs = "";
    for (let i = 0; i < n; i++) {
      const cx = rand() * w, cy = 8 + rand() * h * 0.35, s = 0.7 + rand() * 0.6;
      for (const dx of [0, w]) {
        const x = cx + dx;
        puffs += `<ellipse cx="${f(x)}" cy="${f(cy)}" rx="${f(16 * s)}" ry="${f(5 * s)}"/><ellipse cx="${f(x - 6 * s)}" cy="${f(cy - 3 * s)}" rx="${f(8 * s)}" ry="${f(5 * s)}"/><ellipse cx="${f(x + 5 * s)}" cy="${f(cy - 4 * s)}" rx="${f(9 * s)}" ry="${f(6 * s)}"/>`;
      }
    }
    clouds = `<g fill="#ffffff" opacity=".85" ${c.clouds}><g>${roll(90)}${puffs}</g></g>`;
  }
  return `<rect width="${w}" height="${h}" fill="url(#${p}sky)"/>
  ${stars}${clouds}
  <g opacity=".9"><path d="${far}" ${c.hillFar}>${roll(70)}</path></g>
  <path d="${near}" ${c.hillNear}>${roll(38)}</path>`;
}

/** <style> block for the "auto" theme (prefers-color-scheme media query). */
function buildAutoStyle(dark, light, p) {
  const vars = (t) => `
      --${p}bg: ${t.background};
      --${p}l0: ${t.levels[0]}; --${p}l1: ${t.levels[1]}; --${p}l2: ${t.levels[2]}; --${p}l3: ${t.levels[3]}; --${p}l4: ${t.levels[4]};
      --${p}pipe: ${t.pipe};
      --${p}sky0: ${t.sky[0]}; --${p}sky1: ${t.sky[1]}; --${p}sky2: ${t.sky[2]};
      --${p}hill-far: ${t.hillFar}; --${p}hill-near: ${t.hillNear};
      --${p}empty: ${t.empty}; --${p}empty-op: ${t.emptyOpacity};
      --${p}stars: ${t.stars}; --${p}clouds: ${1 - t.stars};
      --${p}bird-tail: ${t.birdTail}; --${p}bird-body: ${t.birdBody}; --${p}bird-belly: ${t.birdBelly};
      --${p}bird-wing: ${t.birdWing}; --${p}bird-beak: ${t.birdBeak}; --${p}bird-eye: ${t.birdEye}; --${p}bird-glint: ${t.birdGlint};`;
  return `<style>
    :root {${vars(dark)}
    }
    @media (prefers-color-scheme: light) {
      :root {${vars(light)}
      }
    }
    .${p}bg { fill: var(--${p}bg); }
    .${p}l0 { fill: var(--${p}l0); } .${p}l1 { fill: var(--${p}l1); } .${p}l2 { fill: var(--${p}l2); } .${p}l3 { fill: var(--${p}l3); } .${p}l4 { fill: var(--${p}l4); }
    .${p}glow { fill: var(--${p}l4); }
    .${p}pipe { fill: var(--${p}pipe); }
    .${p}sky0 { stop-color: var(--${p}sky0); } .${p}sky1 { stop-color: var(--${p}sky1); } .${p}sky2 { stop-color: var(--${p}sky2); }
    .${p}hill-far { fill: var(--${p}hill-far); } .${p}hill-near { fill: var(--${p}hill-near); }
    .${p}empty { fill: var(--${p}empty); fill-opacity: var(--${p}empty-op); }
    .${p}stars { opacity: var(--${p}stars); } .${p}clouds { opacity: var(--${p}clouds); }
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
  const colors = o.colors ? mergeColorOverrides(baseColors, o.colors) : baseColors;
  // idPrefix namespaces all CSS class names so multiple SVGs in one document
  // never collide. Defaults to "flapy-<theme>-".
  const idPrefix = o.idPrefix ?? `flapy-${theme}-`;

  const { rows, cellSize, cellGap } = o;
  const pitch = cellSize + cellGap;
  const D = o.duration; // seconds per pass
  const sets = o.sets?.length ? o.sets : [{ patterns: ["random"] }];
  const P = sets.length;
  const TOTAL = D * P;

  let cols = normalizeColumns(columns, rows);
  if (cols.length === 0) {
    cols = Array.from({ length: 52 }, () => Array(rows).fill(1));
  }

  const width = cols.length * pitch - cellGap;
  const height = rows * pitch - cellGap;
  const rand = mulberry32(o.seed);
  const randIn = (lo, hi) => lo + rand() * (hi - lo);

  // ---- the flight: linear in x across the middle of each pass ----
  const x0 = -BIRD.tail - 4;
  const x1 = width + 60;
  const flyStart = 0.08 * D;
  const flyEnd = 0.97 * D;
  const speed = (x1 - x0) / (flyEnd - flyStart);
  const timeAt = (x) => flyStart + (x - x0) / speed; // seconds into a pass

  // ---- pipes of every set ----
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
      let next = PATTERNS[name]
        ? clamp(PATTERNS[name](k, maxTop), 0, maxTop)
        : clamp(gapTop + Math.round(randIn(-2, 2)), 0, maxTop);
      // keep neighbouring gaps reachable with a smooth swoop
      if (pipes.length) next = clamp(next, gapTop - o.maxStep, gapTop + o.maxStep);
      gapTop = next;
      pipes.push({ x: i * pitch, col: i, gapTop });
    }
    // gap edges in px: pipes cover whole cells, edges sit in the cell gaps
    const top = (p) => p.gapTop * pitch - cellGap / 2;
    const bottom = (p) => (p.gapTop + gapRows) * pitch - cellGap / 2;
    return { gapRows, pipes, top, bottom };
  });

  // ---- bird path: level through each gap, cosine swoop between gaps ----
  const stepsPerPass = Math.max(2, Math.round((x1 - x0) / 3));
  const birdFrames = [];
  const tilts = [];
  const birdY = []; // per pass: y(x) for the cell glow
  setPipes.forEach(({ pipes, top, bottom }, q) => {
    const b = q * D;
    const zones = pipes.map((p) => ({
      from: p.x - PIPE.lip - BIRD.beak,
      to: p.x + cellSize + PIPE.lip + BIRD.tail, // tail clears the pipe before the swoop
      y: (top(p) + bottom(p)) / 2,
    }));
    const startY = zones.length ? zones[0].y : height / 2;
    const yAt = (x) => {
      if (!zones.length || x <= zones[0].from) return startY;
      for (let i = 0; i < zones.length; i++) {
        const z = zones[i];
        if (x <= z.to) return z.y; // level inside the zone
        const nz = zones[i + 1];
        if (!nz) return z.y;
        if (x < nz.from) {
          const t = (x - z.to) / (nz.from - z.to);
          return z.y + ((nz.y - z.y) * (1 - Math.cos(Math.PI * t))) / 2;
        }
      }
      return zones[zones.length - 1].y;
    };
    birdY.push(yAt);
    birdFrames.push({ t: b, v: `${f(x0)},${f(startY)}` });
    tilts.push("0");
    for (let s = 0; s <= stepsPerPass; s++) {
      const x = x0 + ((x1 - x0) * s) / stepsPerPass;
      const y = yAt(x);
      const slope = (yAt(x + 1) - yAt(x - 1)) / 2;
      tilts.push(f(clamp(Math.atan(slope) * 0.6 * (180 / Math.PI), -25, 25), 1));
      birdFrames.push({ t: b + flyStart + ((flyEnd - flyStart) * s) / stepsPerPass, v: `${f(x)},${f(y)}` });
    }
    // park off the right edge until the next pass starts
    birdFrames.push({ t: b + D - 0.001 * D, v: `${f(x1)},${f(yAt(x1))}` });
    tilts.push("0");
  });
  birdFrames.push({ t: TOTAL, v: `${f(x0)},${f(birdY[0](x0))}` });
  tilts.push("0");

  // ---- colours: inline fills, or CSS classes in auto mode ----
  const autoOv = o.colors ?? null;
  const autoDark = autoOv ? mergeColorOverrides(THEMES.dark, autoOv.dark ? { ...autoOv, ...autoOv.dark } : autoOv) : THEMES.dark;
  const autoLight = autoOv ? mergeColorOverrides(THEMES.light, autoOv.light ? { ...autoOv, ...autoOv.light } : autoOv) : THEMES.light;
  const p = idPrefix;
  // the scene replaces the flat background unless the background is overridden
  const bgOverride = o.colors?.background ?? o.colors?.dark?.background ?? o.colors?.light?.background;
  const scene = bgOverride == null;
  const levelsOverride = o.colors?.levels != null;
  const levelAttr = (lvl) => {
    if (lvl === 0 && scene && !levelsOverride) {
      return isAuto ? `class="${p}empty"` : `fill="${colors.empty}" fill-opacity="${colors.emptyOpacity}"`;
    }
    return isAuto ? `class="${p}l${lvl}"` : `fill="${colors.levels[lvl]}"`;
  };
  const glowAttr = isAuto ? `class="${p}glow"` : `fill="${colors.levels[4]}"`;
  // solid pipe colour, then a shared highlight/shadow gradient on top
  const pipeFill = isAuto ? `class="${p}pipe"` : `fill="${colors.pipe}"`;
  const pipeRect = (x, y, w, h, rx) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ${pipeFill}/>` +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="url(#${p}shade)" stroke="#000" stroke-opacity=".35"/>`;

  // ---- grid: always visible; cells the bird flies over light up ----
  const glowFor = (c, r) => {
    const cx = c * pitch + cellSize / 2;
    const cy = r * pitch + cellSize / 2;
    const hits = [];
    birdY.forEach((yAt, q) => {
      if (Math.abs(yAt(cx) - cy) <= pitch / 2) hits.push(q * D + timeAt(cx));
    });
    return hits;
  };
  const pulse = 0.04 * D;
  const grid = cols
    .map((col, c) =>
      col
        .map((lvl, r) => {
          if (lvl == null) return "";
          const x = c * pitch;
          const y = r * pitch;
          const cell = `<rect x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" rx="2.5" ${levelAttr(lvl)}/>`;
          const hits = glowFor(c, r);
          if (!hits.length) return cell;
          const fr = [{ t: 0, v: 0 }];
          for (const t of hits) {
            fr.push({ t: t - 0.25 * pulse, v: 0 }, { t, v: 0.9 }, { t: t + pulse, v: 0 });
          }
          fr.push({ t: TOTAL, v: 0 });
          const tl = timeline(fr, TOTAL);
          return `${cell}<rect x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" rx="2.5" ${glowAttr} opacity="0"><animate attributeName="opacity" values="${tl.values}" keyTimes="${tl.keyTimes}" dur="${f(TOTAL, 3)}s" repeatCount="indefinite"/></rect>`;
        })
        .join("")
    )
    .join("\n  ");

  // ---- pipes: slide in before the bird arrives, slide out after ----
  const slide = 0.04 * D;
  const ease = { in: "0.2 0.7 0.3 1", out: "0.6 0 0.9 0.4", hold: "0 0 1 1" };
  const pipeSvg = setPipes
    .map(({ pipes, top, bottom }, setIndex) =>
      pipes
        .map((pp) => {
          const b = setIndex * D;
          const enterBy = timeAt(pp.x - PIPE.lip - BIRD.beak) - 0.01 * D; // fully in before the bird's beak
          const tIn = clamp(Math.min(timeAt(pp.x - 150), enterBy - slide), 0.005 * D, D);
          const tOut = clamp(Math.max(timeAt(pp.x + cellSize + PIPE.lip + BIRD.tail + 20), tIn + slide), 0, D - slide - 0.005 * D);
          // offset is how far the piece sits off-screen when hidden
          const track = (off) => {
            const fr = [{ t: 0, v: off, e: ease.hold }];
            if (b > 0) fr.push({ t: b, v: off, e: ease.hold });
            fr.push(
              { t: b + tIn, v: off, e: ease.hold },
              { t: b + tIn + slide, v: 0, e: ease.in },
              { t: b + tOut, v: 0, e: ease.hold },
              { t: b + tOut + slide, v: off, e: ease.out },
              { t: TOTAL, v: off, e: ease.hold }
            );
            const tl = timeline(fr.map((x) => ({ t: x.t, v: `0 ${f(x.v, 1)}` })), TOTAL);
            const splines = fr.slice(1).map((x) => x.e).join(";");
            return `<animateTransform attributeName="transform" type="translate" values="${tl.values}" keyTimes="${tl.keyTimes}" calcMode="spline" keySplines="${splines}" dur="${f(TOTAL, 3)}s" repeatCount="indefinite"/>`;
          };
          const bx = pp.x - PIPE.body;
          const bw = cellSize + 2 * PIPE.body;
          const lx = pp.x - PIPE.lip;
          const lw = cellSize + 2 * PIPE.lip;
          let out = "";
          const gt = top(pp);
          if (gt > 0) {
            const bodyH = gt - PIPE.lipH + PIPE.over;
            out += `<g transform="translate(0 ${f(-gt - PIPE.over, 1)})">${track(-gt - PIPE.over)}` +
              pipeRect(bx, -PIPE.over, bw, f(bodyH, 1), 1.5) +
              pipeRect(lx, f(gt - PIPE.lipH, 1), lw, PIPE.lipH, 1.5) + `</g>`;
          }
          const gb = bottom(pp);
          if (gb < height) {
            const bodyH = height - gb - PIPE.lipH + PIPE.over;
            out += `<g transform="translate(0 ${f(height - gb + PIPE.over, 1)})">${track(height - gb + PIPE.over)}` +
              pipeRect(bx, f(gb + PIPE.lipH, 1), bw, f(bodyH, 1), 1.5) +
              pipeRect(lx, f(gb, 1), lw, PIPE.lipH, 1.5) + `</g>`;
          }
          return out;
        })
        .join("\n  ")
    )
    .join("\n  ");

  const styleBlock = isAuto ? `\n  ${buildAutoStyle(autoDark, autoLight, p)}` : "";
  const isTransparent = isAuto
    ? autoDark.background === "transparent" && autoLight.background === "transparent"
    : colors.background === "transparent";
  const bgAttr = isAuto ? `class="${p}bg"` : `fill="${colors.background}"`;
  const sc = isAuto
    ? { stop: (i) => `class="${p}sky${i}"`, hillFar: `class="${p}hill-far"`, hillNear: `class="${p}hill-near"`, stars: `class="${p}stars"`, clouds: `class="${p}clouds"` }
    : { stop: (i) => `stop-color="${colors.sky[i]}"`, hillFar: `fill="${colors.hillFar}"`, hillNear: `fill="${colors.hillNear}"`, stars: "", clouds: "" };
  const defs = `\n  <defs>` +
    (scene ? `<linearGradient id="${p}sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" ${sc.stop(0)}/><stop offset=".55" ${sc.stop(1)}/><stop offset="1" ${sc.stop(2)}/></linearGradient>` : "") +
    `<linearGradient id="${p}shade" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset=".3" stop-color="#fff" stop-opacity=".1"/><stop offset=".65" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".35"/></linearGradient>` +
    `<clipPath id="${p}clip"><rect width="${width}" height="${height}" rx="6"/></clipPath></defs>`;
  const sceneRand = mulberry32(o.seed ^ 0x5ce4e);
  const bgRect = scene
    ? `\n  ${renderScene(width, height, p, sc, sceneRand, isAuto || colors.stars === 1, isAuto || colors.stars === 0)}`
    : isTransparent ? "" : `\n  <rect width="${width}" height="${height}" ${bgAttr}/>`;
  const birdTl = timeline(birdFrames, TOTAL);
  const visFrames = [{ t: 0, v: 1 }];
  for (let q = 0; q < P; q++) {
    visFrames.push({ t: q * D + 0.985 * D, v: 0 });
    if (q < P - 1) visFrames.push({ t: (q + 1) * D, v: 1 });
  }
  visFrames.push({ t: TOTAL, v: 0 });
  const birdVis = timeline(visFrames, TOTAL);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="GitHub contribution graph played as Flappy Bird">${styleBlock}${defs}
  <g clip-path="url(#${p}clip)">${bgRect}
  ${grid}
  ${pipeSvg}
  ${renderBird(birdTl, tilts.join(";"), birdVis, TOTAL, colors, isAuto ? p : null)}
  </g>
</svg>
`;
}
