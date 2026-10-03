// Local stand-in for `wrangler dev`: runs worker.js on Node with the built-in
// SQLite module playing the part of D1. No npm install needed.
//   node cloudflare/dev-server.mjs            # http://127.0.0.1:8787, key "dev-key", in-memory DB
//   PORT=9000 APP_KEY=abc MK52_DB=sync.db node cloudflare/dev-server.mjs
//   MK52_STATIC=. node cloudflare/dev-server.mjs   # also serve the app from the repo root (same origin)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import worker from "./worker.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const db = new DatabaseSync(process.env.MK52_DB || ":memory:");
db.exec(fs.readFileSync(path.join(here, "schema.sql"), "utf8"));

// Minimal D1-shaped facade over node:sqlite
const D1 = {
  prepare(sql) {
    const make = (params) => ({
      async all() { return { success: true, results: db.prepare(sql).all(...params) }; },
      async first() { return db.prepare(sql).get(...params) ?? null; },
      async run() { const r = db.prepare(sql).run(...params); return { success: true, meta: { changes: Number(r.changes) } }; },
      bind(...p) { return make(p); },
    });
    return make([]);
  },
};
const env = { DB: D1, APP_KEY: process.env.APP_KEY || "dev-key" };
const port = Number(process.env.PORT || 8787);

// Optional: also serve the app from a folder (MK52_STATIC=..), so app + API share
// one origin — handy for browsers that block cross-origin calls to localhost.
const staticDir = process.env.MK52_STATIC ? path.resolve(process.env.MK52_STATIC) : null;
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };
function serveStatic(req, res) {
  let rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (rel === "/") rel = "/index.html";
  const file = path.join(staticDir, rel);
  if (!file.startsWith(staticDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end("not found"); return; }
  res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
  fs.createReadStream(file).pipe(res);
}

http.createServer(async (req, res) => {
  if (staticDir && !req.url.startsWith("/api/")) return serveStatic(req, res);
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const request = new Request("http://127.0.0.1:" + port + req.url, {
    method: req.method,
    headers: req.headers,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
  });
  const out = await worker.fetch(request, env);
  res.writeHead(out.status, Object.fromEntries(out.headers));
  res.end(Buffer.from(await out.arrayBuffer()));
}).listen(port, "127.0.0.1", () => {
  console.log("mk52 sync dev server on http://127.0.0.1:" + port + "  (APP_KEY=" + env.APP_KEY + ")");
});
