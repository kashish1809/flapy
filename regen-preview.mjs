import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { generateFlappySvg } from "./src/flappy.mjs";
import { generateGameSvg } from "./src/game.mjs";
import { loadConfig, resolveColorsForTheme } from "./src/config.mjs";

// Resolve paths from this file so it works from any working directory.
const root = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(root, "dist");
const darkSvgFile = path.join(distDir, "flapy-preview-dark.svg");
const lightSvgFile = path.join(distDir, "flapy-preview-light.svg");
const htmlFile = path.join(root, "preview.html");

// 53 weeks x 7 days of deterministic sample data (levels 0-4), so the
// preview looks like a real contribution graph and never changes between runs.
let seed = 42;
const next = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const columns = Array.from({ length: 53 }, () =>
  Array.from({ length: 7 }, () => {
    const r = next();
    return r < 0.35 ? 0 : r < 0.6 ? 1 : r < 0.8 ? 2 : r < 0.93 ? 3 : 4;
  })
);

// Read config file if present so previews reflect custom colors.
let config;
try {
  config = await loadConfig(undefined, root);
} catch (err) {
  console.warn(`Warning: could not load config: ${err.message}`);
  config = {};
}

const darkColors = resolveColorsForTheme(config.colors ?? null, "dark");
const lightColors = resolveColorsForTheme(config.colors ?? null, "light");

// Same mode and dark palette the real run would use.
const mode = config.mode ?? "game";
const render = (theme, colors) =>
  mode === "classic"
    ? generateFlappySvg(columns, { duration: config.duration ?? 14, theme, colors })
    : generateGameSvg(columns, { theme, colors, crashEvery: config.crashEvery ?? 15 });
const darkTheme =
  mode === "game" && config.theme && !["light", "auto"].includes(config.theme) ? config.theme : "dark";
const darkSvg = render(darkTheme, darkColors);
const lightSvg = render("light", lightColors);

// Also write standalone SVG files for external use.
await fs.mkdir(distDir, { recursive: true });
await fs.writeFile(darkSvgFile, darkSvg, "utf8");
await fs.writeFile(lightSvgFile, lightSvg, "utf8");

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Flapy Preview</title>
<style>
  *, *::before, *::after { box-sizing: border-box; }
  body {
    display: flex; flex-direction: column; justify-content: center; align-items: center;
    min-height: 100vh; margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
    transition: background-color 0.3s;
  }
  body.dark  { background: #0d1117; color: #c9d1d9; }
  body.light { background: #f6f8fa; color: #24292f; }
  .toggle-btn {
    margin-bottom: 24px; padding: 8px 20px; border: none; border-radius: 6px;
    font-size: 14px; font-weight: 600; cursor: pointer; transition: background 0.2s, color 0.2s;
  }
  body.dark  .toggle-btn { background: #30363d; color: #c9d1d9; }
  body.light .toggle-btn { background: #d0d7de; color: #24292f; }
  .toggle-btn:hover { opacity: 0.85; }
  .preview-container { position: relative; }
  .preview-container svg { max-width: 100%; height: auto; }
  .hidden { display: none !important; }
  .label { margin-top: 12px; font-size: 13px; opacity: 0.7; }
</style>
</head>
<body class="dark">
  <button class="toggle-btn" id="themeToggle">Switch to Light Theme</button>
  <div class="preview-container">
    <div id="darkPreview">${darkSvg}</div>
    <div id="lightPreview" class="hidden">${lightSvg}</div>
  </div>
  <div class="label" id="themeLabel">Dark theme</div>
  <script>
    const btn = document.getElementById('themeToggle');
    const darkDiv = document.getElementById('darkPreview');
    const lightDiv = document.getElementById('lightPreview');
    const label = document.getElementById('themeLabel');
    let isDark = true;
    btn.addEventListener('click', () => {
      isDark = !isDark;
      document.body.className = isDark ? 'dark' : 'light';
      darkDiv.classList.toggle('hidden', !isDark);
      lightDiv.classList.toggle('hidden', isDark);
      btn.textContent = isDark ? 'Switch to Light Theme' : 'Switch to Dark Theme';
      label.textContent = isDark ? 'Dark theme' : 'Light theme';
    });
  </script>
</body>
</html>
`;

await fs.writeFile(htmlFile, html, "utf8");

const rel = (p) => path.relative(process.cwd(), p);
console.log(`Wrote ${rel(darkSvgFile)}, ${rel(lightSvgFile)}, and ${rel(htmlFile)}`);
