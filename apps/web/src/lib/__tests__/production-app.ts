/**
 * The production build for end-to-end tests: the static server started the way `pnpm start` starts it,
 * and Chromium, through Playwright, at 1440 × 900. By default after one online visit that
 * installs the service worker, for the offline tests. Run `pnpm build` first.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright";

export const ROOT = join(import.meta.dirname, "../../..");
/** The engine's image fixtures, in `@hexlode/core`. */
export const FIXTURES = join(ROOT, "../../packages/core/src/images/__tests__/fixtures");
const BUILT = join(ROOT, ".output/public/index.html");

/** The address the server prints once it listens. If it stops instead, the error says why. */
function addressOf(server: ChildProcess) {
  return new Promise<string>((resolve, reject) => {
    let output = "";
    server.stderr?.on("data", (chunk) => {
      output += String(chunk);
      const address = /http:\/\/localhost:\d+(?=\n)/.exec(output)?.[0];
      if (address) resolve(address);
    });
    server.once("error", reject);
    server.once("exit", () => reject(new Error(`The static server stopped before it listened.\n${output}`)));
  });
}

export interface ProductionApp {
  base: string;
  context: BrowserContext;
  /** Opens a page in the app's browser context. */
  open: (path: string) => Promise<Page>;
  close: () => Promise<void>;
}

export interface ProductionAppOptions {
  /**
   * Whether to visit the home page once and wait until the service worker controls it, as the
   * offline tests need. Online tests skip the wait. Defaults to true.
   */
  installServiceWorker?: boolean;
}

/**
 * Starts the server and a browser, and visits the home page once online until the service
 * worker controls it, unless `installServiceWorker` is false. `prepare` runs in that first page,
 * such as to save a pipeline tool.
 */
export async function startProductionApp(
  prepare: (page: Page) => Promise<void> = async () => {},
  { installServiceWorker = true }: ProductionAppOptions = {},
): Promise<ProductionApp> {
  if (!existsSync(BUILT)) throw new Error("Run pnpm build first: this test needs the build.");
  let server: ChildProcess | undefined;
  let browser: Browser | undefined;
  const close = async () => {
    server?.kill();
    await browser?.close();
  };
  try {
    // Port 0: the system picks a free one, so test files that run at once never meet on a port.
    const started = spawn(process.execPath, ["scripts/serve.ts", "0"], { cwd: ROOT });
    server = started;
    // Even if a timed-out hook never reaches close(), the server ends with the test process.
    process.once("exit", () => started.kill());
    const base = await addressOf(started);
    browser = await chromium.launch({
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    // Pages, runs and downloads get a minute each, so a busy machine slows tests without failing them.
    context.setDefaultTimeout(60_000);
    const page = await context.newPage();
    await page.goto(`${base}/`);
    if (installServiceWorker) {
      // The worker takes control once it has downloaded the whole build.
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, {
        timeout: 240_000,
      });
    }
    await prepare(page);
    await page.close();
    const open = async (path: string) => {
      const next = await context.newPage();
      await next.goto(`${base}${path}`);
      return next;
    };
    return { base, context, open, close };
  } catch (reason) {
    await close();
    throw reason;
  }
}

/** Presses a tool page's run button, then Download, and returns the downloaded file. */
export async function runAndDownload(page: Page, runLabel: string) {
  await page.getByRole("button", { name: runLabel }).click();
  return download(page);
}

/** Presses Download once it shows and returns the downloaded file. */
export async function download(page: Page) {
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  return new Uint8Array(readFileSync(await (await downloaded).path()));
}

const ZIP_END_OF_DIRECTORY = 0x06054b50;
const ZIP_DIRECTORY_ENTRY = 0x02014b50;
/** The end-of-directory record is 22 bytes plus a comment of at most 65,535 bytes. */
const ZIP_END_SEARCH = 22 + 0xffff;

/**
 * Reads the entries of a ZIP the app delivered. client-zip stores files uncompressed, so each entry
 * is a slice of the archive found through the central directory.
 */
export function readStoredZip(bytes: Uint8Array): { name: string; bytes: Uint8Array }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  const lowest = Math.max(0, bytes.length - ZIP_END_SEARCH);
  while (end >= lowest && view.getUint32(end, true) !== ZIP_END_OF_DIRECTORY) end -= 1;
  if (end < lowest) throw new Error("The download is not a ZIP.");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const entries: { name: string; bytes: Uint8Array }[] = [];
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(at, true) !== ZIP_DIRECTORY_ENTRY) throw new Error("The ZIP's directory is broken.");
    const method = view.getUint16(at + 10, true);
    if (method !== 0) throw new Error("The ZIP holds a compressed entry.");
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    entries.push({ name, bytes: bytes.slice(start, start + size) });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** Waits until the page shows this exact text somewhere visible. */
export function waitForText(page: Page, text: string) {
  return page.getByText(text, { exact: true }).locator("visible=true").first().waitFor();
}

/** Waits until the page shows a heading with this name. */
export function waitForHeading(page: Page, name: string) {
  return page.getByRole("heading", { name }).waitFor();
}
