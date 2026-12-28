/**
 * Serves the built site as Cloudflare Pages does, as far as Hexlode relies on it: `_redirects`,
 * `_headers`, addresses without `.html` or a trailing slash, and the nearest `404.html` with status
 * 404. `pnpm start [port]` and the end-to-end tests run it. Port 0 takes any free one.
 */
import { readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, sep } from "node:path";

import { parseHeaders, parseRedirects, rulePattern } from "../src/lib/pages-rules.ts";

const ROOT = join(import.meta.dirname, "../.output/public");
const PORT = Number(process.argv[2] ?? 3000);
const CONFIG_FILES = new Set(["_headers", "_redirects"]);
const TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".xml": "application/xml",
};

const redirects = parseRedirects(readFileSync(join(ROOT, "_redirects"), "utf8"));
const headerRules = parseHeaders(readFileSync(join(ROOT, "_headers"), "utf8"));

/** The file at a path under the output folder, or undefined. */
function fileAt(path: string) {
  const file = join(ROOT, path);
  if (!file.startsWith(ROOT + sep) || CONFIG_FILES.has(file.slice(ROOT.length + 1))) return undefined;
  return statSync(file, { throwIfNoEntry: false })?.isFile() ? file : undefined;
}

const fileFor = (pathname: string) =>
  pathname === "/" ? fileAt("index.html") : (fileAt(pathname) ?? fileAt(`${pathname}.html`));

function nearestNotFound(pathname: string) {
  for (let folder = dirname(pathname); ; folder = dirname(folder)) {
    const file = fileAt(join(folder, "404.html"));
    if (file || folder === "/") return file;
  }
}

function resolve(pathname: string): { status: number; location?: string; file?: string } {
  const rule = redirects.find(({ from }) => rulePattern(from).test(pathname));
  if (rule && rule.status !== 200) return { status: rule.status, location: rule.to };
  const path = rule ? rule.to : pathname;
  if (path.endsWith(".html")) return { status: 308, location: path.slice(0, -".html".length) };
  if (path !== "/" && path.endsWith("/") && fileFor(path.slice(0, -1))) {
    return { status: 307, location: path.slice(0, -1) };
  }
  const file = fileFor(path);
  return file ? { status: 200, file } : { status: 404, file: nearestNotFound(path) };
}

const server = createServer((request, response) => {
  const { pathname, search } = new URL(request.url ?? "/", "http://localhost");
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }
  const { status, location, file } = resolve(decoded);
  if (location) {
    response.writeHead(status, { location: `${location}${search}` }).end();
    return;
  }
  const headers: Record<string, string> = {
    "cache-control": "public, max-age=0, must-revalidate",
    "content-type": TYPES[extname(file ?? "")] ?? "application/octet-stream",
  };
  for (const rule of headerRules) {
    if (rulePattern(rule.from).test(pathname)) Object.assign(headers, Object.fromEntries(rule.headers));
  }
  response.writeHead(status, headers);
  response.end(file && request.method !== "HEAD" ? readFileSync(file) : undefined);
});

server.listen(PORT, () => {
  const address = server.address();
  const port = address && typeof address === "object" ? address.port : PORT;
  console.warn(`Serving ${ROOT} on http://localhost:${port}`);
});
