#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

import { generateFlappySvg } from "./src/flappy.mjs";
import { resolveRange, toISORangeStrings, trimWeeks } from "./src/dateRange.mjs";
import { validateColor, validateLevelColors } from "./src/colors.mjs";
import { loadConfig, resolveColorsForTheme } from "./src/config.mjs";

const GITHUB_API = "https://api.github.com/graphql";
const DEFAULT_OUTPUT = "dist/flapy.svg";
const DEFAULT_DURATION = 14;
const VALID_THEMES = ["dark", "light", "auto"];
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_ATTEMPTS = 3;

const USAGE = `Usage: node generate.mjs <github-username> [output-file] [options]

Arguments:
  github-username        GitHub account to visualize (or set FLAPY_USERNAME)
  output-file            Where to write the SVG (default: ${DEFAULT_OUTPUT})

Options:
  -o, --output <file>    Same as the output-file argument
  -d, --duration <sec>   Seconds per full flight (default: ${DEFAULT_DURATION})
  -t, --theme <theme>    Color theme: dark, light, or auto (default: dark)
                         Env fallback: FLAPY_THEME
      --all-themes       Write dist/flapy-dark.svg and dist/flapy-light.svg
      --year <YYYY>      Show that calendar year (2005 – current year)
                         Env fallback: FLAPY_YEAR
      --from <YYYY-MM-DD>  Start of a custom date range
      --to   <YYYY-MM-DD>  End of a custom date range (max 1 year from --from)
      --weeks <N>        Keep only the last N weekly columns (1–53)
                         Env fallback: FLAPY_WEEKS
      --config <path>    JSON config file (default: flapy.config.json if present)

  Color overrides (applied on top of the chosen theme):
      --bird-color <color>     Main bird body color (#rgb or #rrggbb)
      --pipe-color <color>     Pipe outline color
      --bg <color>             Background color (also accepts "transparent")
      --level-colors <c0,c1,c2,c3,c4>  Five contribution cell colors

  -h, --help             Show this help

  --year, --from/--to, and --weeks are mutually exclusive.
  If only --from is given, --to defaults to from + 1 year (capped at today).
  If only --to is given, --from defaults to to − 1 year.

Examples:
  node generate.mjs octocat --year 2025
  node generate.mjs octocat --from 2025-03-01 --to 2025-08-31
  node generate.mjs octocat --weeks 26
  node generate.mjs octocat --bird-color "#ff6600" --pipe-color "#8250df"
  node generate.mjs octocat --bg transparent
  node generate.mjs octocat --config my-config.json

Environment:
  GH_TOKEN or GITHUB_TOKEN   Token that can query the GitHub GraphQL API
  FLAPY_THEME                Default theme when --theme is not specified
  FLAPY_YEAR                 Default --year when the flag is not specified
  FLAPY_WEEKS                Default --weeks when the flag is not specified
`;

const QUERY = `
query($login: String!, $from: DateTime, $to: DateTime) {
  user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      contributionCalendar {
        weeks {
          contributionDays {
            contributionLevel
            weekday
          }
        }
      }
    }
  }
}
`;

class UserError extends Error {}

/**
 * Parse color overrides from CLI flags. Returns a colors override object or null.
 */
function parseColorFlags(values) {
  const colors = {};
  let hasAny = false;

  if (values["bird-color"] != null) {
    colors.bird = validateColor(values["bird-color"], "bird-color");
    hasAny = true;
  }
  if (values["pipe-color"] != null) {
    colors.pipe = validateColor(values["pipe-color"], "pipe-color");
    hasAny = true;
  }
  if (values["bg"] != null) {
    colors.background = validateColor(values["bg"], "bg", { allowTransparent: true });
    hasAny = true;
  }
  if (values["level-colors"] != null) {
    colors.levels = validateLevelColors(values["level-colors"], "level-colors");
    hasAny = true;
  }

  return hasAny ? colors : null;
}

function parseCli(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        output: { type: "string", short: "o" },
        duration: { type: "string", short: "d" },
        theme: { type: "string", short: "t" },
        "all-themes": { type: "boolean" },
        year: { type: "string" },
        from: { type: "string" },
        to: { type: "string" },
        weeks: { type: "string" },
        config: { type: "string" },
        "bird-color": { type: "string" },
        "pipe-color": { type: "string" },
        bg: { type: "string" },
        "level-colors": { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    throw new UserError(`${error.message}\n\n${USAGE}`);
  }

  const { values, positionals } = parsed;
  if (values.help) return { help: true };

  // Return raw parsed values for main() to merge with config
  return { values, positionals };
}

/**
 * Merge CLI, env, and config values with proper precedence.
 * CLI flags > env vars > config file > defaults.
 */
function resolveOptions(cliValues, cliPositionals, config) {
  const values = cliValues;

  // Username: CLI > env > config
  const username = (
    cliPositionals[0] ??
    process.env.FLAPY_USERNAME ??
    config.username ??
    ""
  ).trim();
  if (!username) {
    throw new UserError(`Missing GitHub username.\n\n${USAGE}`);
  }
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\[bot\])?$/.test(username)) {
    throw new UserError(`"${username}" is not a valid GitHub username.`);
  }

  // Output: CLI flag > CLI positional > config > default
  const outputFile = values.output ?? cliPositionals[1] ?? config.output ?? DEFAULT_OUTPUT;

  // All themes: CLI flag > config > default
  const allThemes = values["all-themes"] ?? config.allThemes ?? false;

  // Theme: CLI flag > env var > config > default "dark"
  const themeRaw = values.theme ?? process.env.FLAPY_THEME ?? config.theme ?? "dark";
  if (!VALID_THEMES.includes(themeRaw)) {
    throw new UserError(
      `Unknown theme "${themeRaw}". Valid themes are: ${VALID_THEMES.join(", ")}.`
    );
  }

  // Duration: CLI > config > default
  let duration = config.duration ?? DEFAULT_DURATION;
  if (values.duration !== undefined) {
    duration = Number(values.duration);
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new UserError(`--duration must be a positive number, got "${values.duration}".`);
    }
  }

  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (!token) {
    throw new UserError(
      "Missing GH_TOKEN or GITHUB_TOKEN environment variable.\n" +
        'Example: GH_TOKEN="your_token" node generate.mjs YOUR_USERNAME'
    );
  }

  // Date range: CLI flags > env vars > config
  const hasCliRange =
    values.year != null || values.from != null || values.to != null || values.weeks != null;
  const hasEnvRange =
    process.env.FLAPY_YEAR != null || process.env.FLAPY_WEEKS != null;

  let yearRaw, fromRaw, toRaw, weeksRaw;
  if (hasCliRange) {
    yearRaw = values.year;
    fromRaw = values.from;
    toRaw = values.to;
    weeksRaw = values.weeks;
  } else if (hasEnvRange) {
    yearRaw = process.env.FLAPY_YEAR;
    weeksRaw = process.env.FLAPY_WEEKS;
  } else {
    yearRaw = config.year;
    fromRaw = config.from;
    toRaw = config.to;
    weeksRaw = config.weeks;
  }

  let range;
  try {
    range = resolveRange({ year: yearRaw, from: fromRaw, to: toRaw, weeks: weeksRaw });
  } catch (error) {
    throw new UserError(error.message);
  }

  // Colors: CLI flags > config (per-theme resolved later in main())
  let cliColors;
  try {
    cliColors = parseColorFlags(values);
  } catch (error) {
    throw new UserError(error.message);
  }

  return {
    username,
    outputFile,
    duration,
    token,
    theme: themeRaw,
    allThemes,
    rangeFrom: range.from,
    rangeTo: range.to,
    weeks: range.weeks,
    cliColors,
    configColors: config.colors ?? null,
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function requestOnce(username, token, rangeFrom, rangeTo) {
  const variables = { login: username };
  if (rangeFrom) {
    const isoRange = toISORangeStrings(rangeFrom, rangeTo);
    variables.from = isoRange.from;
    variables.to = isoRange.to;
  }

  const response = await fetch(GITHUB_API, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "flapy",
    },
    body: JSON.stringify({ query: QUERY, variables }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  let json;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  return { response, json };
}

// Retries network failures, timeouts, 429 and 5xx with a short backoff.
async function fetchContributions(username, token, rangeFrom, rangeTo) {
  let lastError;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const { response, json } = await requestOnce(username, token, rangeFrom, rangeTo);

      if (response.status === 401) {
        throw new UserError(
          "GitHub rejected the token (HTTP 401). Check that GH_TOKEN is valid and not expired."
        );
      }

      if (response.status === 429 || response.status >= 500) {
        throw new Error(`GitHub API returned HTTP ${response.status}.`);
      }

      if (!response.ok) {
        throw new UserError(
          `GitHub API request failed with HTTP ${response.status}: ${
            json?.message ?? "Unknown error"
          }`
        );
      }

      if (!json) {
        throw new Error(`GitHub returned invalid JSON (HTTP ${response.status}).`);
      }

      if (json.errors?.length) {
        const notFound = json.errors.some((e) => e.type === "NOT_FOUND");
        if (notFound) {
          throw new UserError(`GitHub user "${username}" was not found.`);
        }
        throw new UserError(
          `GitHub GraphQL error: ${json.errors.map((e) => e.message).join("; ")}`
        );
      }

      const weeks =
        json.data?.user?.contributionsCollection?.contributionCalendar?.weeks;
      if (!Array.isArray(weeks) || weeks.length === 0) {
        throw new UserError(`Could not find contribution data for "${username}".`);
      }
      return weeks;
    } catch (error) {
      if (error instanceof UserError) throw error;
      lastError = error;
      if (attempt < MAX_ATTEMPTS) {
        const delay = 1000 * 2 ** (attempt - 1);
        console.warn(
          `Attempt ${attempt}/${MAX_ATTEMPTS} failed (${error.message}). Retrying in ${delay / 1000}s...`
        );
        await sleep(delay);
      }
    }
  }

  throw new Error(
    `Could not reach GitHub after ${MAX_ATTEMPTS} attempts: ${lastError?.message ?? "unknown error"}`
  );
}

// Place each day by its weekday so partial first/last weeks line up with rows.
function convertWeeksToColumns(weeks) {
  return weeks.map((week) => {
    const column = Array(7).fill(null);
    for (const day of week?.contributionDays ?? []) {
      if (Number.isInteger(day.weekday) && day.weekday >= 0 && day.weekday <= 6) {
        column[day.weekday] = day.contributionLevel;
      }
    }
    return column;
  });
}

// Write to a temp file first so a crash never leaves a half-written SVG.
async function writeFileSafely(file, contents) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  try {
    await fs.writeFile(tmp, contents, "utf8");
    await fs.rename(tmp, file);
  } catch (error) {
    await fs.rm(tmp, { force: true });
    throw error;
  }
}

/**
 * Build the final colors override object for a specific theme.
 * CLI colors override config colors.
 */
function buildColorsForTheme(cliColors, configColors, theme) {
  const configForTheme = resolveColorsForTheme(configColors, theme);

  if (!cliColors && !configForTheme) return undefined;

  // CLI colors win over config colors (flat merge)
  return { ...configForTheme, ...cliColors };
}

async function main() {
  const rawCli = parseCli(process.argv.slice(2));
  if (rawCli.help) {
    console.log(USAGE);
    return;
  }

  // Load config file
  let config;
  try {
    config = await loadConfig(rawCli.values.config, process.cwd());
  } catch (error) {
    throw new UserError(error.message);
  }

  const opts = resolveOptions(rawCli.values, rawCli.positionals, config);
  const {
    username, outputFile, duration, token, theme, allThemes,
    rangeFrom, rangeTo, weeks, cliColors, configColors,
  } = opts;

  console.log(`Fetching GitHub contributions for ${username}...`);
  let columns = convertWeeksToColumns(
    await fetchContributions(username, token, rangeFrom, rangeTo)
  );

  // --weeks: trim to last N columns after fetching
  columns = trimWeeks(columns, weeks);

  if (allThemes) {
    const darkColors = buildColorsForTheme(cliColors, configColors, "dark");
    const lightColors = buildColorsForTheme(cliColors, configColors, "light");

    const darkSvg = generateFlappySvg(columns, { duration, theme: "dark", colors: darkColors });
    const lightSvg = generateFlappySvg(columns, { duration, theme: "light", colors: lightColors });

    const dir = path.dirname(outputFile);
    const darkFile = path.join(dir, "flapy-dark.svg");
    const lightFile = path.join(dir, "flapy-light.svg");

    await writeFileSafely(darkFile, darkSvg);
    await writeFileSafely(lightFile, lightSvg);

    console.log(`Generated ${darkFile} and ${lightFile} successfully.`);
  } else if (theme === "auto") {
    const darkForAuto = buildColorsForTheme(cliColors, configColors, "dark");
    const lightForAuto = buildColorsForTheme(cliColors, configColors, "light");
    const hasAny = cliColors || darkForAuto || lightForAuto;
    const autoColors = hasAny
      ? { ...(cliColors ?? {}), dark: darkForAuto, light: lightForAuto }
      : undefined;
    const svg = generateFlappySvg(columns, { duration, theme, colors: autoColors });
    await writeFileSafely(outputFile, svg);
    console.log(`Generated ${outputFile} successfully.`);
  } else {
    const colorsOverride = buildColorsForTheme(cliColors, configColors, theme);
    const svg = generateFlappySvg(columns, { duration, theme, colors: colorsOverride });
    await writeFileSafely(outputFile, svg);
    console.log(`Generated ${outputFile} successfully.`);
  }

  console.log(`Processed ${columns.length} contribution columns.`);
}

// Guard: only run main() when this file is the entry point.
const isEntryPoint =
  process.argv[1] &&
  (await fs.realpath(process.argv[1]).catch(() => process.argv[1])) ===
    (await fs.realpath(fileURLToPath(import.meta.url)).catch(() => fileURLToPath(import.meta.url)));

if (isEntryPoint) {
  main().catch((error) => {
    console.error(
      error instanceof UserError
        ? error.message
        : `Generation failed: ${error.message}`
    );
    process.exit(1);
  });
}

// Export for testing (only useful when imported, main() won't run).
export {
  parseCli,
  resolveOptions,
  convertWeeksToColumns,
  fetchContributions,
  buildColorsForTheme,
  parseColorFlags,
  UserError,
  QUERY,
};
