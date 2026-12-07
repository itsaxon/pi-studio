#!/usr/bin/env node
/**
 * Zero-dependency static server for the landing page.
 *
 *   node scripts/serve-site.mjs [--port 8080]
 *
 * Serves site/ so the page can be checked locally exactly as Pages serves it.
 */

import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const siteRoot = resolve(fileURLToPath(new URL("../site/", import.meta.url)));
const portFlag = process.argv.indexOf("--port");
const port = Number(portFlag === -1 ? process.env.PORT || 8080 : process.argv[portFlag + 1]);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("Invalid port. Usage: node scripts/serve-site.mjs [--port 8080]");
  process.exit(1);
}

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

function send(res, status, body, type = "text/plain; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
  });
  res.end(body);
}

const server = createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  } catch {
    send(res, 400, "Bad request\n");
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    send(res, 405, "Method not allowed\n");
    return;
  }

  const relative = normalize(pathname).replace(/^([/\\])+/, "");
  let filePath = resolve(join(siteRoot, relative));

  if (filePath !== siteRoot && !filePath.startsWith(siteRoot + sep)) {
    send(res, 403, "Forbidden\n");
    return;
  }

  try {
    if (statSync(filePath).isDirectory()) {
      filePath = join(filePath, "index.html");
      statSync(filePath);
    }
  } catch {
    send(res, 404, "Not found\n");
    return;
  }

  const type = types[extname(filePath).toLowerCase()] || "application/octet-stream";
  res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(filePath).pipe(res);
});

server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`Port ${port} is already in use. Pass --port <number> to pick another.`);
    process.exit(1);
  }
  throw err;
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Pi Studio site → http://127.0.0.1:${port}/`);
  console.log(`Serving ${siteRoot}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}