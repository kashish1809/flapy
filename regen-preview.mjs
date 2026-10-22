import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { generateFlappySvg } from "./src/flappy.mjs";

// Resolve paths from this file so it works from any working directory.
const root = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(root, "dist");
const svgFile = path.join(distDir, "flapy-preview.svg");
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

const svg = generateFlappySvg(columns, { duration: 14 });

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Flapy Preview</title>
<style>
  body { background: #0d1117; display: flex; justify-content: center; align-items: center; height: 100vh; margin: 0; }
  svg { max-width: 100%; height: auto; }
</style>
</head>
<body>${svg}</body>
</html>
`;

await fs.mkdir(distDir, { recursive: true });
await fs.writeFile(svgFile, svg, "utf8");
await fs.writeFile(htmlFile, html, "utf8");

console.log(`Wrote ${path.relative(process.cwd(), svgFile)} and ${path.relative(process.cwd(), htmlFile)}`);
