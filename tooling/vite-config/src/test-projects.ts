import type { TestProjectInlineConfiguration } from "vite-plus";

import { browserInstances, browserProvider } from "./test-browser.ts";

type ProjectTestOptions = NonNullable<TestProjectInlineConfiguration["test"]>;
type BrowserOptions = NonNullable<ProjectTestOptions["browser"]>;

/**
 * Test files live in `__tests__/` beside the code. The suffix picks the project: `.test.ts` runs in
 * Node, `.browser.test.ts` in a real browser, `.e2e.test.ts` against a production build, and `.scale.test.ts` only on request.
 */
export const TEST_FILE_KINDS = ["browser", "e2e", "scale"] as const;

export type TestFileKind = (typeof TEST_FILE_KINDS)[number];

export function testFiles(kind: TestFileKind) {
  return [`src/**/__tests__/**/*.${kind}.test.ts`];
}

export const UNIT_TEST_FILES = ["src/**/__tests__/**/*.test.ts"];

const NOT_UNIT_TEST_FILES = TEST_FILE_KINDS.flatMap(testFiles);

/** Plain logic tests in Node: every `.test.ts` that names no other kind. */
export function unitProject(
  options: Omit<ProjectTestOptions, "name" | "include"> = {},
): TestProjectInlineConfiguration {
  return {
    extends: true,
    test: {
      environment: "node",
      exclude: NOT_UNIT_TEST_FILES,
      ...options,
      name: "unit",
      include: UNIT_TEST_FILES,
    },
  };
}

export interface BrowserProjectOptions {
  name: string;
  include: string[];
  exclude?: string[];
  testTimeout?: number;
  commands?: BrowserOptions["commands"];
}

/** Tests in headless browsers through Playwright, one instance per browser in `VITEST_BROWSERS`. */
export function browserProject({
  name,
  include,
  exclude = [],
  testTimeout,
  commands,
}: BrowserProjectOptions): TestProjectInlineConfiguration {
  return {
    extends: true,
    test: {
      name,
      include,
      exclude,
      testTimeout,
      browser: {
        enabled: true,
        headless: true,
        screenshotFailures: false,
        commands,
        provider: browserProvider(),
        instances: browserInstances(),
      },
    },
  };
}
