// Serves the try-it page locally: http://localhost:8080
// "/" is site/index.html and "/src/*" are the generator modules it imports.
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 8080;
const TYPES = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript; charset=utf-8" };

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost").pathname;
    let file = null;
    if (url === "/" || url === "/index.html") file = path.join(root, "site", "index.html");
    else if (/^\/src\/[\w-]+\.mjs$/.test(url)) file = path.join(root, url);
    try {
      if (!file) throw new Error("not found");
      const body = await fs.readFile(file);
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)], "Cache-Control": "no-store" });
      res.end(body);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
    }
  })
  .listen(port, () => console.log(`flapy try-it page: http://localhost:${port}`));
