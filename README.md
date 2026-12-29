# flapy

Turn your GitHub contribution graph into an animated Flappy Bird game.

A bird flies left to right through pipes drawn over your real contribution grid. When it reaches the end of a pass, the cells tumble away and the next set of pipes begins. The output is a single self-contained `.svg` with no JavaScript, so it works anywhere GitHub renders images, including your profile README.

<p align="center">
  <img alt="Flapy: a Flappy Bird animation over a GitHub contribution graph" src="dist/flapy-dark.svg#gh-dark-mode-only" width="725">
  <img alt="Flapy: a Flappy Bird animation over a GitHub contribution graph" src="dist/flapy-light.svg#gh-light-mode-only" width="725">
</p>

## Features

- Uses your real contribution levels, so the grid is yours
- Pure SVG and CSS animation, no scripts, no external requests
- Three pipe sets with different patterns (wave, stairs, zigzag, hump, random) that rotate each pass
- Deterministic output: the same data produces the same SVG, so scheduled commits only change when your contributions do
- Dark and light themes, plus an "auto" mode that follows the viewer's system preference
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

## Themes

Flapy supports **dark**, **light**, and **auto** color themes.

| Theme | Description |
| --- | --- |
| `dark` (default) | Dark background, green contribution cells |
| `light` | White background, GitHub-like light green cells |
| `auto` | Embeds a CSS `@media (prefers-color-scheme)` block so the SVG adapts to the viewer's system setting |

### CLI usage

```bash
# Generate a light-theme SVG
GH_TOKEN="..." node generate.mjs YOUR_USERNAME -t light

# Generate both dark and light SVGs at once
GH_TOKEN="..." node generate.mjs YOUR_USERNAME --all-themes
```

The `--all-themes` flag writes `dist/flapy-dark.svg` and `dist/flapy-light.svg` in one run.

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
import { generateFlappySvg } from "./src/flappy.mjs";

const svg = generateFlappySvg(columns, { theme: "light" });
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

# Custom pipe outline color
GH_TOKEN="..." node generate.mjs YOUR_USERNAME --pipe-color "#8250df"

# Transparent background (omits the background rect)
GH_TOKEN="..." node generate.mjs YOUR_USERNAME --bg transparent

# Custom contribution cell colors (exactly 5 values)
GH_TOKEN="..." node generate.mjs YOUR_USERNAME --level-colors "#ebedf0,#9be9a8,#40c463,#30a14e,#216e39"

# Combine multiple overrides
GH_TOKEN="..." node generate.mjs YOUR_USERNAME --bird-color "#0088ff" --pipe-color "#ff4444" --bg "#0d1117"
```

Color values must be `#rgb` or `#rrggbb` (plus `transparent` for `--bg` only). Named colors, `url()`, and other CSS values are rejected for security.

Overrides apply on top of the chosen theme. With `--all-themes`, the same overrides apply to both files.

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
  "theme": "dark",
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

For different colors in dark and light mode, nest overrides under `dark` and `light` inside `colors`:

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
| `src/flappy.mjs` | SVG generator (`generateFlappySvg`) |
| `src/colors.mjs` | Color validation, shade derivation, and palette merging |
| `src/config.mjs` | Config file loading and validation |
| `src/dateRange.mjs` | Date-range parsing and validation |
| `regen-preview.mjs` | Builds the sample preview used by `npm run preview` |
| `flapy.config.example.json` | Example config file with all supported keys |
| `test/flappy.test.mjs` | Test suite |
| `.github/workflows/flapy.yml` | Weekly regeneration workflow |

## Customization

The generator exposes its settings through the options object passed to `generateFlappySvg(columns, options)`. Defaults live at the top of `src/flappy.mjs`:

| Option | Default | Meaning |
| --- | --- | --- |
| `theme` | `"dark"` | Color theme: `"dark"`, `"light"`, or `"auto"` |
| `duration` | `14` | Seconds for one full flight |
| `pipeEvery` | `4` | A pipe every N columns |
| `pipeOffset` | `1` | Column index of the first pipe |
| `gapRows` | `3` | Height of the pipe gap, in rows |
| `fallDuration` | `0.6` | Seconds a cell group takes to tumble away |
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
