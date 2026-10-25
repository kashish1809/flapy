#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";

import { generateFlappySvg } from "./src/flappy.mjs";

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
  -h, --help             Show this help

Environment:
  GH_TOKEN or GITHUB_TOKEN   Token that can query the GitHub GraphQL API
  FLAPY_THEME                Default theme when --theme is not specified
`;

const QUERY = `
query($login: String!) {
  user(login: $login) {
    contributionsCollection {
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
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    throw new UserError(`${error.message}\n\n${USAGE}`);
  }

  const { values, positionals } = parsed;
  if (values.help) return { help: true };

  const username = (positionals[0] ?? process.env.FLAPY_USERNAME ?? "").trim();
  if (!username) {
    throw new UserError(`Missing GitHub username.\n\n${USAGE}`);
  }
  // GitHub usernames: letters, digits, single hyphens (bots may end in [bot]).
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\[bot\])?$/.test(username)) {
    throw new UserError(`"${username}" is not a valid GitHub username.`);
  }

  const outputFile = values.output ?? positionals[1] ?? DEFAULT_OUTPUT;
  const allThemes = values["all-themes"] ?? false;

  // Theme: CLI flag > env var > default "dark"
  const themeRaw = values.theme ?? process.env.FLAPY_THEME ?? "dark";
  if (!VALID_THEMES.includes(themeRaw)) {
    throw new UserError(
      `Unknown theme "${themeRaw}". Valid themes are: ${VALID_THEMES.join(", ")}.`
    );
  }

  let duration = DEFAULT_DURATION;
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

  return { username, outputFile, duration, token, theme: themeRaw, allThemes };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function requestOnce(username, token) {
  const response = await fetch(GITHUB_API, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "flapy",
    },
    body: JSON.stringify({ query: QUERY, variables: { login: username } }),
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
async function fetchContributions(username, token) {
  let lastError;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const { response, json } = await requestOnce(username, token);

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

async function main() {
  const cli = parseCli(process.argv.slice(2));
  if (cli.help) {
    console.log(USAGE);
    return;
  }

  const { username, outputFile, duration, token, theme, allThemes } = cli;

  console.log(`Fetching GitHub contributions for ${username}...`);
  const columns = convertWeeksToColumns(await fetchContributions(username, token));

  if (allThemes) {
    const darkSvg = generateFlappySvg(columns, { duration, theme: "dark" });
    const lightSvg = generateFlappySvg(columns, { duration, theme: "light" });

    const dir = path.dirname(outputFile);
    const darkFile = path.join(dir, "flapy-dark.svg");
    const lightFile = path.join(dir, "flapy-light.svg");

    await writeFileSafely(darkFile, darkSvg);
    await writeFileSafely(lightFile, lightSvg);

    console.log(`Generated ${darkFile} and ${lightFile} successfully.`);
  } else {
    const svg = generateFlappySvg(columns, { duration, theme });
    await writeFileSafely(outputFile, svg);
    console.log(`Generated ${outputFile} successfully.`);
  }

  console.log(`Processed ${columns.length} contribution columns.`);
}

main().catch((error) => {
  console.error(
    error instanceof UserError
      ? error.message
      : `Generation failed: ${error.message}`
  );
  process.exit(1);
});
