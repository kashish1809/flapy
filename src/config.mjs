// Config file loading and validation.
// Reads flapy.config.json if present, validates all values with the same
// rules as the CLI, and returns a structured config object.

import fs from "node:fs/promises";
import path from "node:path";
import { validateColor, validateLevelColors } from "./colors.mjs";
import { resolveRange } from "./dateRange.mjs";
import { GAME_THEMES } from "./game.mjs";

const KNOWN_KEYS = new Set([
  "username",
  "output",
  "mode",
  "theme",
  "crashEvery",
  "duration",
  "year",
  "from",
  "to",
  "weeks",
  "allThemes",
  "colors",
]);

const KNOWN_COLOR_KEYS = new Set([
  "bird",
  "pipe",
  "background",
  "levels",
  "dark",
  "light",
]);

// Classic mode accepts dark/light/auto; game mode adds named palettes.
// Whether a theme fits the chosen mode is checked when options are resolved.
const VALID_THEMES = [...new Set(["dark", "light", "auto", ...GAME_THEMES])];
const VALID_MODES = ["game", "classic"];

/**
 * Load and validate a flapy config file.
 *
 * @param {string|undefined} explicitPath  The --config value (undefined = use default)
 * @param {string} cwd  Current working directory for the default lookup
 * @returns {object}  The validated config object (empty {} if no config found)
 */
export async function loadConfig(explicitPath, cwd) {
  let configPath;
  let isExplicit = false;

  if (explicitPath != null) {
    configPath = path.resolve(cwd, explicitPath);
    isExplicit = true;
  } else {
    configPath = path.resolve(cwd, "flapy.config.json");
  }

  let raw;
  try {
    raw = await fs.readFile(configPath, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") {
      if (isExplicit) {
        throw new Error(`Config file not found: ${configPath}`);
      }
      return {}; // No default config → empty
    }
    throw new Error(`Could not read config file ${configPath}: ${err.message}`);
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `Invalid JSON in config file ${configPath}: ${err.message}`
    );
  }

  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error(
      `Config file ${configPath} must contain a JSON object, not ${Array.isArray(data) ? "an array" : typeof data}.`
    );
  }

  // Warn about unknown keys
  for (const key of Object.keys(data)) {
    if (!KNOWN_KEYS.has(key)) {
      console.warn(`Warning: unknown key "${key}" in ${configPath} (ignored).`);
    }
  }

  return validateConfig(data, configPath);
}

/**
 * Validate all config values and return a clean config object.
 */
function validateConfig(data, filePath) {
  const config = {};

  if (data.username != null) {
    if (typeof data.username !== "string" || !data.username.trim()) {
      throw new Error(
        `Invalid "username" in ${filePath}: must be a non-empty string.`
      );
    }
    const trimmed = data.username.trim();
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\[bot\])?$/.test(trimmed)) {
      throw new Error(
        `Invalid "username" in ${filePath}: "${trimmed}" is not a valid GitHub username.`
      );
    }
    config.username = trimmed;
  }

  if (data.output != null) {
    if (typeof data.output !== "string" || !data.output.trim()) {
      throw new Error(
        `Invalid "output" in ${filePath}: must be a non-empty string.`
      );
    }
    config.output = data.output.trim();
  }

  if (data.mode != null) {
    if (!VALID_MODES.includes(data.mode)) {
      throw new Error(
        `Invalid "mode" in ${filePath}: ${JSON.stringify(data.mode)}. Valid modes are: ${VALID_MODES.join(", ")}.`
      );
    }
    config.mode = data.mode;
  }

  if (data.crashEvery != null) {
    if (!Number.isInteger(data.crashEvery) || data.crashEvery < 0 || data.crashEvery > 100) {
      throw new Error(
        `Invalid "crashEvery" in ${filePath}: must be a whole number from 0 to 100, got ${JSON.stringify(data.crashEvery)}.`
      );
    }
    config.crashEvery = data.crashEvery;
  }

  if (data.theme != null) {
    if (!VALID_THEMES.includes(data.theme)) {
      throw new Error(
        `Invalid "theme" in ${filePath}: "${data.theme}". Valid themes are: ${VALID_THEMES.join(", ")}.`
      );
    }
    config.theme = data.theme;
  }

  if (data.duration != null) {
    const d = Number(data.duration);
    if (!Number.isFinite(d) || d <= 0) {
      throw new Error(
        `Invalid "duration" in ${filePath}: must be a positive number, got ${JSON.stringify(data.duration)}.`
      );
    }
    config.duration = d;
  }

  if (data.year != null) {
    config.year = String(data.year);
  }

  if (data.from != null) {
    if (typeof data.from !== "string") {
      throw new Error(
        `Invalid "from" in ${filePath}: must be a YYYY-MM-DD string.`
      );
    }
    config.from = data.from;
  }

  if (data.to != null) {
    if (typeof data.to !== "string") {
      throw new Error(
        `Invalid "to" in ${filePath}: must be a YYYY-MM-DD string.`
      );
    }
    config.to = data.to;
  }

  if (data.weeks != null) {
    config.weeks = String(data.weeks);
  }

  if (config.year != null || config.from != null || config.to != null || config.weeks != null) {
    try {
      resolveRange({
        year: config.year,
        from: config.from,
        to: config.to,
        weeks: config.weeks,
      });
    } catch (err) {
      throw new Error(`Invalid date range in ${filePath}: ${err.message}`);
    }
  }

  if (data.allThemes != null) {
    if (typeof data.allThemes !== "boolean") {
      throw new Error(
        `Invalid "allThemes" in ${filePath}: must be true or false.`
      );
    }
    config.allThemes = data.allThemes;
  }

  if (data.colors != null) {
    config.colors = validateColorConfig(data.colors, filePath);
  }

  return config;
}

/**
 * Validate the colors config section.
 * Supports flat colors: { bird, pipe, background, levels }
 * or per-theme: { dark: {...}, light: {...} }
 * or a mix of flat + per-theme.
 */
function validateColorConfig(colors, filePath) {
  if (typeof colors !== "object" || colors === null || Array.isArray(colors)) {
    throw new Error(
      `Invalid "colors" in ${filePath}: must be an object.`
    );
  }

  // Warn about unknown color keys
  for (const key of Object.keys(colors)) {
    if (!KNOWN_COLOR_KEYS.has(key)) {
      console.warn(
        `Warning: unknown key "colors.${key}" in ${filePath} (ignored).`
      );
    }
  }

  const result = {};

  // Flat color overrides
  if (colors.bird != null) {
    result.bird = validateColor(colors.bird, "colors.bird");
  }
  if (colors.pipe != null) {
    result.pipe = validateColor(colors.pipe, "colors.pipe");
  }
  if (colors.background != null) {
    result.background = validateColor(colors.background, "colors.background", {
      allowTransparent: true,
    });
  }
  if (colors.levels != null) {
    result.levels = validateLevelColors(colors.levels, "colors.levels");
  }

  // Per-theme overrides
  if (colors.dark != null) {
    result.dark = validateSingleThemeColors(colors.dark, "colors.dark", filePath);
  }
  if (colors.light != null) {
    result.light = validateSingleThemeColors(colors.light, "colors.light", filePath);
  }

  return result;
}

function validateSingleThemeColors(obj, label, filePath) {
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) {
    throw new Error(`Invalid "${label}" in ${filePath}: must be an object.`);
  }
  const result = {};
  if (obj.bird != null) result.bird = validateColor(obj.bird, `${label}.bird`);
  if (obj.pipe != null) result.pipe = validateColor(obj.pipe, `${label}.pipe`);
  if (obj.background != null) {
    result.background = validateColor(obj.background, `${label}.background`, {
      allowTransparent: true,
    });
  }
  if (obj.levels != null) {
    result.levels = validateLevelColors(obj.levels, `${label}.levels`);
  }
  return result;
}

/**
 * Resolve color overrides for a specific theme.
 *
 * Given the full colors config and the target theme ("dark" or "light"),
 * returns a flat { bird, pipe, background, levels } override object
 * (or undefined if no overrides). Per-theme values win over flat values.
 */
export function resolveColorsForTheme(colorsConfig, theme) {
  if (!colorsConfig) return undefined;

  const flat = {};
  let hasFlatOverrides = false;
  for (const key of ["bird", "pipe", "background", "levels"]) {
    if (colorsConfig[key] != null) {
      flat[key] = colorsConfig[key];
      hasFlatOverrides = true;
    }
  }

  const perTheme = colorsConfig[theme];
  if (!perTheme && !hasFlatOverrides) return undefined;

  // Per-theme overrides win over flat
  return { ...flat, ...perTheme };
}

