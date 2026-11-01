// Color validation, normalization, shade derivation, and palette merging.
// Pure helpers shared by the CLI and config file validation.
// Security-sensitive: values go into SVG markup and CSS.

/**
 * Validate a color string. Accepts only #rgb and #rrggbb (and optionally
 * "transparent" when allowTransparent is true). Rejects everything else
 * including named colors, url(), quotes, angle brackets, semicolons, etc.
 *
 * Returns the normalized lowercase #rrggbb string, or "transparent".
 * Throws with a clear message on invalid input.
 */
export function validateColor(value, label, { allowTransparent = false } = {}) {
  if (typeof value !== "string") {
    throw new Error(
      `${label} must be a string. Example: ${label} "#ff6600"`
    );
  }
  const v = value.trim();

  if (allowTransparent && v.toLowerCase() === "transparent") {
    return "transparent";
  }

  // Strictly match #rgb or #rrggbb — nothing else.
  const m3 = /^#([0-9a-fA-F]{3})$/.exec(v);
  const m6 = /^#([0-9a-fA-F]{6})$/.exec(v);

  if (!m3 && !m6) {
    const hint = allowTransparent
      ? ` or "transparent"`
      : "";
    throw new Error(
      `Invalid color for ${label}: "${value}". ` +
        `Use #rgb or #rrggbb${hint}. Example: --${label.replace(/\s+/g, "-")} "#ff6600"`
    );
  }

  if (m3) {
    // Expand #rgb → #rrggbb
    const [r, g, b] = m3[1];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }

  return `#${m6[1]}`.toLowerCase();
}

/**
 * Validate exactly 5 comma-separated level colors.
 * Returns an array of 5 normalized #rrggbb strings.
 */
export function validateLevelColors(value, label) {
  if (typeof value === "string") {
    value = value.split(",").map((s) => s.trim());
  }
  if (!Array.isArray(value) || value.length !== 5) {
    throw new Error(
      `${label} must be exactly 5 colors (comma-separated). ` +
        `Example: --level-colors "#ebedf0,#9be9a8,#40c463,#30a14e,#216e39"`
    );
  }
  return value.map((c, i) => validateColor(c, `${label}[${i}]`));
}

// ---- Color math helpers ----

/**
 * Parse a normalized #rrggbb string into [r, g, b] (0–255).
 */
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

/**
 * Convert [r, g, b] (0–255) to normalized #rrggbb.
 */
function rgbToHex(r, g, b) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((c) => c.toString(16).padStart(2, "0"))
      .join("")
  );
}

/**
 * Darken a color by a factor (0 = black, 1 = unchanged).
 */
function darken(hex, factor) {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(r * factor, g * factor, b * factor);
}

/**
 * Lighten a color towards white by a factor (0 = unchanged, 1 = white).
 */
function lighten(hex, factor) {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(
    r + (255 - r) * factor,
    g + (255 - g) * factor,
    b + (255 - b) * factor
  );
}

/**
 * Shift hue towards red/orange for the beak.
 */
function toBeakColor(hex) {
  const [r, g, b] = hexToRgb(hex);
  // Push towards warm red-orange: boost red, reduce green and blue
  return rgbToHex(
    Math.min(255, r * 1.1 + 30),
    g * 0.45,
    b * 0.2
  );
}

/**
 * Derive a full bird palette from a single body color.
 * Returns { birdBody, birdTail, birdWing, birdBelly, birdBeak, birdEye, birdGlint }.
 * Eye and glint stay unchanged from the base theme.
 */
export function deriveBirdColors(bodyColor, baseTheme) {
  const body = validateColor(bodyColor, "bird-color");
  return {
    birdBody: body,
    birdTail: darken(body, 0.65),
    birdWing: darken(body, 0.65),
    birdBelly: lighten(body, 0.55),
    birdBeak: toBeakColor(body),
    birdEye: baseTheme.birdEye,
    birdGlint: baseTheme.birdGlint,
  };
}

/**
 * Merge color overrides onto a base theme palette.
 *
 * overrides: { bird, pipe, background, levels }
 * All fields are optional. `bird` triggers deriveBirdColors.
 *
 * Returns a new palette object (does not mutate the base).
 */
export function mergeColorOverrides(baseTheme, overrides) {
  if (!overrides) return { ...baseTheme };

  const result = { ...baseTheme };

  if (overrides.bird) {
    Object.assign(result, deriveBirdColors(overrides.bird, baseTheme));
  }

  if (overrides.pipe) {
    result.pipe = validateColor(overrides.pipe, "pipe-color");
  }

  if (overrides.background) {
    result.background = validateColor(overrides.background, "bg", {
      allowTransparent: true,
    });
  }

  if (overrides.levels) {
    result.levels = validateLevelColors(overrides.levels, "level-colors");
  }

  return result;
}
