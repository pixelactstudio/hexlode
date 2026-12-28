/**
 * What `vite build` leaves to do before the output can be published: upload the source maps to
 * PostHog error tracking when its key is set, delete every map, give unknown addresses under
 * `/tools/` the app shell, and refuse a file too large for Cloudflare Pages.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

import { env } from "#/env";

const OUTPUT = join(import.meta.dirname, "../.output/public");
/** The largest file Cloudflare Pages takes. */
const MAX_FILE_BYTES = 25 * 1024 * 1024;
/** PostHog's command-line tool. It reads its key, project and host from the `HOG_*` variables. */
const HOG = "hog@1.3.4";

const files = () =>
  readdirSync(OUTPUT, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));

/** A failed upload only costs readable stack traces, so it never fails the build. */
function uploadSourceMaps() {
  if (!env.HOG_PERSONAL_API_KEY || !env.HOG_PROJECT_ID) {
    console.warn("HOG_PERSONAL_API_KEY or HOG_PROJECT_ID is not set, so source maps were not uploaded.");
    return;
  }
  const { version } = JSON.parse(readFileSync(join(OUTPUT, "version.json"), "utf8")) as { version: string };
  const upload = spawnSync(
    "npx",
    ["--yes", HOG, "error-tracking", "process", OUTPUT, "--kind", "js"].concat([
      "--release-name",
      "hexlode-web",
      "--release-version",
      version,
    ]),
    { stdio: "inherit" },
  );
  if (upload.status !== 0) {
    console.warn("The source map upload failed, so PostHog shows minified stack traces for this build.");
  }
}

uploadSourceMaps();
for (const file of files()) if (file.endsWith(".map")) rmSync(file);
copyFileSync(join(OUTPUT, "app-shell.html"), join(OUTPUT, "tools/404.html"));

const oversized = files().filter((file) => statSync(file).size > MAX_FILE_BYTES);
if (oversized.length > 0) {
  console.error(`These files are over 25 MiB, which Cloudflare Pages refuses:\n${oversized.join("\n")}`);
  process.exit(1);
}
