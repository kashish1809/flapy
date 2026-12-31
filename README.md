# flapy

Turn your GitHub contribution graph into an animated Flappy Bird game.

Your contribution grid breaks apart and rebuilds itself into pillars made of your own blocks. A bird then flaps through the gaps the way a player would, tapping up and falling between taps, while a score bar fills along the bottom. Every so often the player slips: the bird clips a pillar, falls, and it's game over. Then the grid reforms and the next round begins.

The output is a single self-contained `.svg` with no JavaScript, so it works anywhere GitHub renders images, including your profile README.

<p align="center">
  <img alt="Flapy: a Flappy Bird animation over a GitHub contribution graph" src="dist/flapy-dark.svg#gh-dark-mode-only" width="725">
  <img alt="Flapy: a Flappy Bird animation over a GitHub contribution graph" src="dist/flapy-light.svg#gh-light-mode-only" width="725">
</p>

## Features

- Uses your real contribution levels: the pillars are built from your own blocks, busiest days first
- A bird with tap-and-fall physics that always clears the gaps, except when it doesn't
- One flight in 15 (configurable) ends in a crash at a random pillar, with a GAME OVER card showing the score
- Flat score bar along the bottom, with the score shown small at its right end
- Six color palettes on GitHub's dark background `#0d1117` (green, ocean, ember, violet, sakura, mono), plus light and auto
- Pure SVG and CSS animation, no scripts, no external requests
- Deterministic output: the same data produces the same SVG, so scheduled commits only change when your contributions do
- A calmer layout is available as `--mode classic`: the grid sits in a scrolling night (or day) sky while pipes slide in over it
- Zero dependencies, just Node.js
- Optional GitHub Actions workflow to refresh the SVG weekly

## Quick start

**Requirements**

- Node.js 22 or newer
- A GitHub token that can query the GraphQL API for contribution data (a fine-grained or classic personal access token works)

**Generate**

```bash
GH_TOKEN="your_token_here" node generate.mjs YOUR_GITHUB_USERNAME
```

The SVG is written to `dist/flapy.svg`. Pass a second argument to choose another path:

```bash
GH_TOKEN="your_token_here" node generate.mjs YOUR_GITHUB_USERNAME path/to/output.svg
```

`GITHUB_TOKEN` is also accepted if `GH_TOKEN` is not set.

> Never commit your token or paste it into source code. Use an environment variable, or a local `.env` file that is git-ignored. The project does not load `.env` files automatically.

## Modes

| Mode | What it shows |
| --- | --- |
| `game` (default) | The grid breaks apart and rebuilds into pillars, a physics-driven bird flies through them with a score bar, and one flight in 15 ends in a crash |
| `classic` | The grid sits in a sky scene: a starry night (dark) or a cloudy day (light), with two layers of hills scrolling behind it. Shaded pipes slide in from the edges ahead of the bird and out behind it, and the cells it flies over light up in a trail. Setting a background colour (`--bg`) swaps the scene for that flat colour |

```bash
GH_TOKEN="..." node generate.mjs YOUR_USERNAME --mode classic
```

You can also set `FLAPY_MODE` or `"mode"` in the config file.

### How one round of game mode plays

1. Your contribution graph is shown as GitHub draws it.
2. Every block shakes loose and scatters.
3. Blocks fly into pillars, left to right, using your busiest days first. The rest of the grid fades out.
4. The bird flies through. Gravity pulls it down and it taps up in time for each gap.
5. Each pillar crumbles once the bird is past it, then the grid reforms and the next pillar pattern begins.

### Crashes

SVG animations can't roll dice, so the crash schedule is baked into the file. In each block of `crashEvery` flights (default 15), exactly one flight crashes. Which flight, which pillar (any score, including 0) and which mistake (a missed tap, or one tap too many) are picked from a seed derived from your contribution data. So the crashes move around whenever your graph changes. One SVG holds 4 such blocks before it repeats.

```bash
# Crash more often
GH_TOKEN="..." node generate.mjs YOUR_USERNAME --crash-every 5

# Never crash
GH_TOKEN="..." node generate.mjs YOUR_USERNAME --crash-every 0
```

Valid values are 0 to 100. `--duration` only applies to classic mode: game mode sets its own timing so the bird can always physically make each gap.

### File size

A game-mode SVG is around 650 KB, because every block carries its own animation. It is mostly repeated text: GitHub serves SVGs gzipped, so viewers download about 35 KB, and git stores it compressed too.

## Themes

| Theme | Modes | Description |
| --- | --- | --- |
| `dark` (default) | both | Game: same as `green`. Classic: starry night sky, green cells, blue pipes |
| `green` | game | GitHub dark background, GitHub greens, orange bird |
| `ocean` | game | GitHub dark background, blues, yellow bird |
| `ember` | game | GitHub dark background, oranges, blue bird |
| `violet` | game | GitHub dark background, purples, orange bird |
| `sakura` | game | GitHub dark background, pinks, cyan bird |
| `mono` | game | GitHub dark background, greys, red bird |
| `light` | both | White background, GitHub-like light green cells |
| `auto` | both | Embeds a CSS `@media (prefers-color-scheme)` block so the SVG adapts to the viewer's system setting |

### CLI usage

```bash
# Generate a light-theme SVG
GH_TOKEN="..." node generate.mjs YOUR_USERNAME -t light

# Generate both dark and light SVGs at once
GH_TOKEN="..." node generate.mjs YOUR_USERNAME --all-themes
```

The `--all-themes` flag writes `dist/flapy-dark.svg` and `dist/flapy-light.svg` in one run. In game mode, if you also pass a palette such as `--theme ocean`, the dark file uses that palette.

You can also set the `FLAPY_THEME` environment variable as a fallback when `--theme` is not specified.

### Embedding with automatic theme switching

Use GitHub's theme fragments so each viewer sees the image that matches their GitHub theme (Settings → Appearance):

```markdown
![Flapy](dist/flapy-dark.svg#gh-dark-mode-only)
![Flapy](dist/flapy-light.svg#gh-light-mode-only)
```

Or use a single auto-themed SVG (the SVG itself switches colors via CSS):

```bash
GH_TOKEN="..." node generate.mjs YOUR_USERNAME -t auto -o dist/flapy-auto.svg
```

```markdown
![Flapy](https://raw.githubusercontent.com/YOUR_USERNAME/YOUR_REPO/main/dist/flapy-auto.svg)
```

### Programmatic usage

```js
import { generateGameSvg } from "./src/game.mjs";
import { generateFlappySvg } from "./src/flappy.mjs";

const game = generateGameSvg(columns, { theme: "ocean", crashEvery: 15 });
const classic = generateFlappySvg(columns, { theme: "light" });
```

## Date range

By default flapy shows the last 12 months of contributions (GitHub's default). You can customize the time range:

### `--year`

Show a full calendar year (January 1 – December 31):

```bash
GH_TOKEN="..." node generate.mjs YOUR_USERNAME --year 2025
```

Years before 2005 and years in the future are rejected. You can also set the `FLAPY_YEAR` environment variable as a fallback.

### `--from` / `--to`

Specify a custom date range in `YYYY-MM-DD` format:

```bash
GH_TOKEN="..." node generate.mjs YOUR_USERNAME --from 2025-03-01 --to 2025-08-31
```

- If only `--from` is given, `--to` defaults to one year later (capped at today).
- If only `--to` is given, `--from` defaults to one year earlier.
- GitHub's API allows **at most 1 year** between `--from` and `--to`. Longer ranges are rejected.

### `--weeks`

Keep only the last N weekly columns of the default (last 12 months) data:

```bash
GH_TOKEN="..." node generate.mjs YOUR_USERNAME --weeks 26
```

Valid values: 1–53. The data is fetched normally and then trimmed, so this does not change the API query. You can also set the `FLAPY_WEEKS` environment variable as a fallback.

### Combining options

`--year`, `--from`/`--to`, and `--weeks` are **mutually exclusive**. Using more than one gives a clear error.

When `--all-themes` is used, the date range applies to both generated files.

## Custom colors

All color options are optional. With none of them, output is identical to the defaults.

### CLI flags

```bash
# Custom bird color (tail, wing, belly, beak derived automatically)
GH_TOKEN="..." node generate.mjs YOUR_USERNAME --bird-color "#ff6600"

# Custom pipe color (classic: pipes; game: score bar)
GH_TOKEN="..." node generate.mjs YOUR_USERNAME --pipe-color "#8250df"

# Transparent background (omits the background rect)
GH_TOKEN="..." node generate.mjs YOUR_USERNAME --bg transparent

# Custom contribution cell colors (exactly 5 values)
GH_TOKEN="..." node generate.mjs YOUR_USERNAME --level-colors "#ebedf0,#9be9a8,#40c463,#30a14e,#216e39"

# Combine multiple overrides
GH_TOKEN="..." node generate.mjs YOUR_USERNAME --bird-color "#0088ff" --pipe-color "#ff4444" --bg "#0d1117"
```

Color values must be `#rgb` or `#rrggbb` (plus `transparent` for `--bg` only). Named colors, `url()`, and other CSS values are rejected for security.

Overrides apply on top of the chosen theme. With `--all-themes`, the same overrides apply to both files. In game mode the score bar uses the deepest non-empty level color (level 1) unless `--pipe-color` is set.

### Programmatic usage

```js
const svg = generateFlappySvg(columns, {
  theme: "dark",
  colors: { bird: "#ff6600", pipe: "#8250df", background: "transparent" },
});
```

## Config file

You can store all options in a JSON file instead of passing them on the command line.

### Loading

- `--config <path>` loads a specific file. If the file is missing, it's an error.
- Without `--config`, flapy looks for `flapy.config.json` in the current directory. If it doesn't exist, it's silently ignored.

### Supported keys

```json
{
  "username": "YOUR_GITHUB_USERNAME",
  "output": "dist/flapy.svg",
  "mode": "game",
  "theme": "dark",
  "crashEvery": 15,
  "duration": 14,
  "allThemes": true,
  "year": 2025,
  "from": "2025-03-01",
  "to": "2025-08-31",
  "weeks": 26,
  "colors": {
    "bird": "#ff6600",
    "pipe": "#8250df",
    "background": "#15181d",
    "levels": ["#1c2127", "#063424", "#0b472a", "#176c34", "#04c449"]
  }
}
```

> JSON does not support comments. See `flapy.config.example.json` for a complete example with all keys.

### Per-theme colors

For different colors in dark and light mode, nest overrides under `dark` and `light` inside `colors`. The dark game palettes (`green`, `ocean`, `ember`, `violet`, `sakura`, `mono`) use the `dark` overrides:

```json
{
  "colors": {
    "dark": {
      "bird": "#f5a623",
      "pipe": "#3ddc6b"
    },
    "light": {
      "bird": "#e8912d",
      "pipe": "#8250df"
    }
  }
}
```

Flat color keys (outside `dark`/`light`) act as defaults. Per-theme keys override them.

### Precedence

From highest to lowest priority:

1. **CLI flags** (`--bird-color`, `--theme`, etc.)
2. **Environment variables** (`FLAPY_THEME`, `FLAPY_YEAR`, etc.)
3. **Config file** (`flapy.config.json`)
4. **Built-in defaults**

### Validation

- Unknown keys produce a warning but do not cause an error.
- Invalid values (bad colors, invalid dates, etc.) produce a clear error with the file path.
- All color values follow the same strict validation as the CLI flags.
- Date range exclusivity rules apply to config values too.

### Using the config file in GitHub Actions

Commit `flapy.config.json` to your repository. The workflow will pick it up automatically. The username can stay in the `FLAPY_USERNAME` repository variable (it takes precedence over the config file).

## Add it to your profile README

Once `dist/flapy-dark.svg` and `dist/flapy-light.svg` are committed to a repository (see the automation section below), embed them with:

```markdown
![Flapy](https://raw.githubusercontent.com/YOUR_USERNAME/YOUR_REPO/main/dist/flapy-dark.svg#gh-dark-mode-only)
![Flapy](https://raw.githubusercontent.com/YOUR_USERNAME/YOUR_REPO/main/dist/flapy-light.svg#gh-light-mode-only)
```

Use the `raw.githubusercontent.com` URL so the animation is served as an image and keeps playing.

## Try it in the browser

**Live: https://kashish1809.github.io/flapy/** (published by `.github/workflows/pages.yml` whenever `site/` or `src/` changes).

`site/index.html` is a try-it page: type any GitHub username and watch their graph play, switch mode, theme and crash rate, and download the SVG. Run it locally with:

```bash
npm run site
```

Then open http://localhost:8080 (set `PORT` to change it). The page loads public contribution levels from [github-contributions-api](https://github.com/grubersjoe/github-contributions-api), so it needs no token. It also has a sample-data button that works offline.

## Preview without a token

Generate a sample using deterministic placeholder data:

```bash
npm run preview
```

This writes `preview.html` and preview SVGs for both themes under `dist/`. Open `preview.html` in a browser to watch the animation and toggle between themes. All preview files are ignored by Git.

## Automate with GitHub Actions

The workflow at `.github/workflows/flapy.yml` regenerates `dist/flapy-dark.svg` and `dist/flapy-light.svg` every Sunday at midnight UTC and on demand. Edit the `cron` line to change the schedule.

1. **Add a repository variable** named `FLAPY_USERNAME` with the GitHub account to visualize. (Names starting with `GITHUB_` are reserved by GitHub, so that prefix cannot be used.)
2. **Add a repository secret** named `CONTRIBUTIONS_TOKEN` containing your token.
3. Go to **Settings → Actions → General → Workflow permissions** and choose **Read and write permissions**, so the workflow can commit the SVG.
4. Go to **Actions → Generate Flapy Contribution Graph → Run workflow** and check the logs.

If the token is missing or cannot read the requested user, the run fails with a clear error in the logs.

## Project layout

| Path | Purpose |
| --- | --- |
| `generate.mjs` | CLI: fetches contributions from GitHub and writes the SVG |
| `src/game.mjs` | Game mode generator (`generateGameSvg`): pillars, bird physics, crashes, score bar, themes |
| `src/flappy.mjs` | Classic mode generator (`generateFlappySvg`) |
| `src/colors.mjs` | Color validation, shade derivation, and palette merging |
| `src/config.mjs` | Config file loading and validation |
| `src/dateRange.mjs` | Date-range parsing and validation |
| `site/index.html` | Try-it page: any username, live preview, theme picker, SVG download |
| `.github/workflows/pages.yml` | Publishes the try-it page to GitHub Pages |
| `serve-site.mjs` | Local server for the try-it page (`npm run site`) |
| `regen-preview.mjs` | Builds the sample preview used by `npm run preview` |
| `flapy.config.example.json` | Example config file with all supported keys |
| `test/flappy.test.mjs` | Tests for classic mode, the CLI, config, colors and date ranges |
| `test/game.test.mjs` | Tests for game mode: every grid width, theme, crash case and animation timing |
| `.github/workflows/flapy.yml` | Weekly regeneration workflow |

## Customization

### Game mode

`generateGameSvg(columns, options)` in `src/game.mjs`:

| Option | Default | Meaning |
| --- | --- | --- |
| `theme` | `"dark"` | Any theme from the table above |
| `colors` | none | `{ bird, pipe, background, levels }`, plus `{ dark, light }` for `auto` |
| `crashEvery` | `15` | One flight in N crashes; `0` = never |
| `seed` | hash of the data | Seed for the crash schedule and block motion |
| `idPrefix` | `"fg-<theme>-"` | Prefix for CSS classes and ids, so several SVGs can share one page |

Pillar spacing, gap size and the bird physics are constants at the top of `src/game.mjs`. The tests check that the bird clears every gap at every grid width, so run `npm test` after changing them.

### Classic mode

The classic generator exposes its settings through the options object passed to `generateFlappySvg(columns, options)`. Defaults live at the top of `src/flappy.mjs`:

| Option | Default | Meaning |
| --- | --- | --- |
| `theme` | `"dark"` | Color theme: `"dark"`, `"light"`, or `"auto"` |
| `duration` | `14` | Seconds for one full flight |
| `pipeEvery` | `6` | A pipe every N columns |
| `pipeOffset` | `2` | Column index of the first pipe |
| `gapRows` | `3` | Height of the pipe gap, in rows |
| `maxStep` | `2` | Most rows the gap can move between neighbouring pipes |
| `seed` | `1809` | Seed for deterministic randomness |
| `sets` | 3 sets | Pipe patterns per pass, cycled in order |

Available pattern names: `wave`, `stairs`, `stairsDown`, `zigzag`, `hump`, `random`.

The CLI exposes `theme`, `duration`, colors, and the date range (see the flags above). The other options are only available when calling `generateFlappySvg` from code.

## Tests

```bash
npm test
```

## Troubleshooting

- **`Missing GH_TOKEN or GITHUB_TOKEN environment variable`**: export a token before running.
- **`Could not find contribution data`**: check the username spelling and that the token can read that user.
- **Workflow fails on push**: confirm workflow permissions are set to read and write (step 3 above).
- **Image does not animate in your README**: link to the `raw.githubusercontent.com` file, not the `github.com/.../blob/...` page.

## License

MIT
