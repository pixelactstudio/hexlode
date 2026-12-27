/**
 * Tests the package as a site gets it. Packs `@hexlode/sdk` and `@hexlode/format` as npm would
 * publish them, installs them in a copy of `consumer/`, outside the workspace, and uses them there:
 * in Node.js, from the command, in TypeScript, in a Vite build and dev server, and from another
 * origin as from a CDN. The other tests run the sources, so only this finds a file, an export or a
 * type the package leaves out. Build both packages first.
 */
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { promisify, stripVTControlCharacters } from "node:util";
import { chromium } from "playwright";

const run = promisify(execFile);
const sdk = join(import.meta.dirname, "..");
const format = join(sdk, "../format");
const photo = await readFile(join(sdk, "../core/src/images/__tests__/fixtures/photo.jpg"));
const work = await mkdtemp(join(tmpdir(), "hexlode-consumer-"));
const app = join(work, "app");

/** The oldest Vite the plugin supports. `consumer/package.json` has the newest. */
const OLDEST_VITE = "6.4.6";
const TIMEOUT = 60_000;
/** What every way of running the pipeline makes of the 48 by 32 photo. */
const RESULT = { name: "photo.webp", type: "image/webp", width: 24 };
/** A typing mistake, which only a check finds: the pipeline still runs, with another width. */
const TYPO = "pipeline.nodes[1].settings.widht";

const cleanups = [() => rm(work, { recursive: true, force: true })];

/** Runs a command that has to fail, and gives what it printed. */
async function fails(command, args, options) {
  try {
    await run(command, args, options);
  } catch (error) {
    return { code: error.code, output: `${error.stdout}${error.stderr}` };
  }
  throw new Error(`${command} ${args.join(" ")} should have failed.`);
}

const bin = (name) => join(app, "node_modules/.bin", name);
const inApp = { cwd: app };

let port = 5310;

/** Starts a Vite server of the app and resolves with its address. */
async function startVite(...args) {
  port += 1;
  const child = spawn(bin("vite"), [...args, "--host", "127.0.0.1", "--port", String(port), "--strictPort"], inApp);
  cleanups.push(() => child.kill());
  let output = "";
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Vite did not start:\n${output}`)), TIMEOUT);
    const read = (chunk) => {
      output += stripVTControlCharacters(String(chunk));
      const address = `http://127.0.0.1:${port}`;
      if (!output.includes(address)) return;
      clearTimeout(timer);
      resolve(address);
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("exit", (code) => reject(new Error(`Vite stopped with ${code}:\n${output}`)));
  });
}

const TYPES = {
  ".js": "text/javascript",
  ".wasm": "application/wasm",
  ".html": "text/html",
  ".json": "application/json",
};

/** Serves a folder on an origin of its own, to every other origin, as a CDN does. */
async function serve(folder) {
  const server = createServer((request, response) => {
    const path = join(folder, normalize(new URL(request.url, "http://localhost").pathname));
    const file = createReadStream(path);
    file.on("open", () => {
      response.writeHead(200, {
        "access-control-allow-origin": "*",
        "content-type": TYPES[extname(path)] ?? "application/octet-stream",
      });
      file.pipe(response);
    });
    file.on("error", () => response.writeHead(404).end());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

/** Calls one of the functions the page puts on `window.site` with the photo. */
function onSite(page, name) {
  return page.evaluate(
    ([key, bytes]) => window.site[key](new File([new Uint8Array(bytes)], "photo.jpg", { type: "image/jpeg" })),
    [name, [...photo]],
  );
}

async function openPage(browser, address) {
  const page = await browser.newPage();
  page.setDefaultTimeout(TIMEOUT);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(address);
  return { page, errors };
}

async function install() {
  for (const directory of [sdk, format]) {
    await run("pnpm", ["pack", "--pack-destination", work], { cwd: directory });
  }
  const tarballs = (await readdir(work)).filter((name) => name.endsWith(".tgz")).map((name) => join(work, name));
  assert.equal(tarballs.length, 2);
  await cp(join(sdk, "consumer"), app, { recursive: true });
  await run("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts", ...tarballs], inApp);
  await mkdir(join(app, "public"));
  await cp(join(app, "web.json"), join(app, "public/web.json"));
}

/** Writes a file of the app with its `width` setting mistyped, or as it should be. */
async function writePipeline(file, isBroken) {
  const text = await readFile(join(sdk, "consumer/web.json"), "utf8");
  await writeFile(join(app, file), isBroken ? text.replace('"width":', '"widht":') : text);
}

const steps = {
  "runs in Node.js": () => run("node", ["node.mjs"], inApp),

  "checks pipelines from the command": async () => {
    const { stdout } = await run(bin("hexlode-sdk"), ["check"], inApp);
    assert.match(stdout, /ok +public\/web\.json\nok +web\.json\n2 pipeline files checked, no errors\./);
    await writePipeline("typo.json", true);
    const broken = await fails(bin("hexlode-sdk"), ["check"], inApp);
    assert.equal(broken.code, 1);
    assert.ok(broken.output.includes(TYPO), broken.output);
    await rm(join(app, "typo.json"));
    assert.equal((await fails(bin("hexlode-sdk"), ["check", "node_modules/typescript/lib"], inApp)).code, 1);
    assert.equal((await fails(bin("hexlode-sdk"), ["chekc"], inApp)).code, 2);
  },

  "has types that fit a strict project": async () => {
    await run(bin("tsc"), ["-p", "tsconfig.json"], inApp);
    await run(bin("tsc"), ["-p", "tsconfig.config.json"], inApp);
  },

  "stops a build with a broken pipeline": async () => {
    await writePipeline("public/web.json", true);
    const { output } = await fails(bin("vite"), ["build"], inApp);
    assert.ok(output.includes(TYPO), output);
    await writePipeline("public/web.json", false);
  },

  "processes photos on a site built with Vite": async (browser) => {
    await run(bin("vite"), ["build"], inApp);
    const { page, errors } = await openPage(browser, await startVite("preview"));
    assert.deepEqual(await onSite(page, "run"), RESULT);
    assert.deepEqual(await onSite(page, "drop"), RESULT);
    assert.deepEqual(await onSite(page, "check"), { ok: true, problems: [] });
    assert.deepEqual(errors, []);
    await page.close();
  },

  "shows a broken pipeline on the page while a site is developed": async (browser) => {
    await writePipeline("public/web.json", true);
    const { page, errors } = await openPage(browser, await startVite());
    const overlay = page.locator("vite-error-overlay");
    await overlay.getByText(TYPO).waitFor();
    // The element says it too, for sites without the plugin.
    await page.waitForFunction(() => "site" in window);
    await onSite(page, "drop");
    assert.ok(
      errors.some((text) => text.startsWith("Hexlode:") && text.includes(TYPO)),
      errors.join("\n"),
    );
    await writePipeline("public/web.json", false);
    await overlay.waitFor({ state: "detached" });
    await page.waitForFunction(() => "site" in window);
    assert.deepEqual(await onSite(page, "drop"), RESULT);
    await writePipeline("public/web.json", true);
    await overlay.getByText(TYPO).waitFor();
    await writePipeline("public/web.json", false);
    await overlay.waitFor({ state: "detached" });
    await page.close();
  },

  "processes photos when it is loaded from a CDN": async (browser) => {
    const cdn = await serve(join(app, "node_modules/@hexlode/sdk/dist"));
    const site = join(work, "plain");
    await mkdir(site);
    await cp(join(app, "web.json"), join(site, "web.json"));
    await writeFile(
      join(site, "index.html"),
      `<!doctype html><title>Plain</title><link rel="icon" href="data:," /><hexlode-drop name="photos" pipeline="/web.json"></hexlode-drop>
      <script type="module" src="${cdn}/index.js"></script>`,
    );
    const { page, errors } = await openPage(browser, `${await serve(site)}/index.html`);
    const result = await page.evaluate(
      async (bytes) => {
        await customElements.whenDefined("hexlode-drop");
        const file = new File([new Uint8Array(bytes)], "photo.jpg", { type: "image/jpeg" });
        const [made] = await document.querySelector("hexlode-drop").process([file]);
        return { name: made.name, type: made.type, width: (await createImageBitmap(made)).width };
      },
      [...photo],
    );
    assert.deepEqual(result, RESULT);
    assert.deepEqual(errors, []);
    await page.close();
  },

  "builds with the oldest Vite it supports": async (browser) => {
    await run("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts", `vite@${OLDEST_VITE}`], inApp);
    await run(bin("tsc"), ["-p", "tsconfig.config.json"], inApp);
    await run(bin("vite"), ["build"], inApp);
    const { page } = await openPage(browser, await startVite("preview"));
    assert.deepEqual(await onSite(page, "run"), RESULT);
    await page.close();
  },
};

let failed = 0;
try {
  for (const directory of [sdk, format]) await stat(join(directory, "dist"));
  await install();
  const browser = await chromium.launch();
  cleanups.push(() => browser.close());
  for (const [name, step] of Object.entries(steps)) {
    try {
      await step(browser);
      console.log(`ok   ${name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL ${name}\n${error.stack}\n${error.stdout ?? ""}${error.stderr ?? ""}`);
    }
  }
} finally {
  for (const cleanup of cleanups.toReversed()) await cleanup();
}
process.exitCode = failed > 0 ? 1 : 0;
