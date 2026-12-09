import { defineConfig } from "vite-plus";

const sharedIgnorePatterns = [
  ".agents/**",
  ".claude/**",
  "**/.output/**",
  "**/.nitro/**",
  "**/.tanstack/**",
  "**/.turbo/**",
  "**/coverage/**",
  "**/dist/**",
  "**/node_modules/**",
  "**/playwright-report/**",
  "**/routeTree.gen.ts",
  "**/test-results/**",
  "crates/**/target/**",
  "apps/web/src/features/theme/hexlode.js",
  "apps/web/src/features/theme/hexlode.d.ts",
  "apps/web/src/features/theme/hexlode.variants.d.ts",
];

const vitestImportPatterns = [
  {
    regex: "^(vitest|@vitest/browser)(/|-|$)",
    message: "Import Vitest through vite-plus: vite-plus/test, or vite-plus for config.",
  },
];

const viteImportPatterns = [{ regex: "^vite(/|$)", message: "Import Vite through vite-plus." }];

const APP_BOUNDARY_MESSAGE = "Packages never import an app. Move the shared code into a package.";

const appImportPaths = [
  { name: "@hexlode/web", message: APP_BOUNDARY_MESSAGE },
  { name: "@hexlode/api", message: APP_BOUNDARY_MESSAGE },
];

const appImportPatterns = [
  { group: ["@hexlode/web/*", "@hexlode/api/*"], message: APP_BOUNDARY_MESSAGE },
  { regex: "(^|/)apps/", message: APP_BOUNDARY_MESSAGE },
];

const CLIENT_BOUNDARY_MESSAGE = "Backend-only. Talk to the API from the client.";

const SERVER_REPORTS_MESSAGE =
  "Server-only error and log reports. In the web app, only its server modules import it; see WEB_SERVER_FILES.";

/** Server reports, which client code must never pull into a bundle. */
const serverReportsImportPaths = [
  { name: "@hexlode/server-reports", message: SERVER_REPORTS_MESSAGE, allowTypeImports: true },
  { name: "posthog-node", message: SERVER_REPORTS_MESSAGE, allowTypeImports: true },
];

const clientRestrictedImportPaths = [
  ...serverReportsImportPaths,
  { name: "@hexlode/database", message: CLIENT_BOUNDARY_MESSAGE, allowTypeImports: true },
  {
    name: "@hexlode/auth",
    message: "Backend-only. Import the client helpers from @hexlode/auth/client.",
    allowTypeImports: true,
  },
  {
    name: "@hexlode/api-contract",
    message: "The route definitions pull Hono in. Import the schemas from @hexlode/api-contract/client.",
    allowTypeImports: true,
  },
  { name: "drizzle-orm", message: "Backend-only ORM.", allowTypeImports: true },
  { name: "better-auth", message: "Backend-only. Import the client helpers from @hexlode/auth/client." },
  { name: "pg", message: CLIENT_BOUNDARY_MESSAGE },
  { name: "hono", message: CLIENT_BOUNDARY_MESSAGE, allowTypeImports: true },
  { name: "bun", message: "Backend-only runtime API." },
];

/** Web app files that run only in the Nitro server, so they may import the server reports. */
const WEB_SERVER_FILES = ["apps/web/src/server.ts", "apps/web/src/features/usage/server-reports.ts"];

const clientRestrictedImportPatterns = [
  { group: ["@hexlode/database/*"], message: CLIENT_BOUNDARY_MESSAGE, allowTypeImports: true },
  {
    group: ["@hexlode/auth/*", "!@hexlode/auth/client", "!@hexlode/auth/constants"],
    message: "Backend-only. Import the client helpers from @hexlode/auth/client or @hexlode/auth/constants.",
    allowTypeImports: true,
  },
  {
    group: ["@hexlode/api-contract/*", "!@hexlode/api-contract/client"],
    message: "The route definitions pull Hono in. Import the schemas from @hexlode/api-contract/client.",
    allowTypeImports: true,
  },
  { group: ["drizzle-orm/*"], message: "Backend-only ORM.", allowTypeImports: true },
  { group: ["hono/*"], message: CLIENT_BOUNDARY_MESSAGE, allowTypeImports: true },
];

const FORMAT_BOUNDARY_MESSAGE =
  "@hexlode/format is the contract both engines read. It imports no other workspace and no app.";

const formatImportPatterns = [
  { group: ["@hexlode/*", "@hexlode/*/**"], message: FORMAT_BOUNDARY_MESSAGE },
  { group: ["react", "react/*", "react-dom", "react-dom/*"], message: FORMAT_BOUNDARY_MESSAGE },
  { regex: "(^|/)apps/", message: FORMAT_BOUNDARY_MESSAGE },
];

const CORE_BOUNDARY_MESSAGE =
  "@hexlode/core is the browser engine in plain TypeScript. It imports only @hexlode/format from the workspace, and no React.";

const coreImportPatterns = [
  {
    group: ["@hexlode/*", "@hexlode/*/**", "!@hexlode/format", "!@hexlode/format/**"],
    message: CORE_BOUNDARY_MESSAGE,
  },
  { group: ["react", "react/*", "react-dom", "react-dom/*"], message: CORE_BOUNDARY_MESSAGE },
  { regex: "(^|/)apps/", message: CORE_BOUNDARY_MESSAGE },
];

const HOST_BROWSER_BOUNDARY_MESSAGE =
  "@hexlode/host-browser runs the engine in browsers. It imports only @hexlode/core and @hexlode/format from the workspace, and no React.";

const hostBrowserImportPatterns = [
  {
    group: [
      "@hexlode/*",
      "@hexlode/*/**",
      "!@hexlode/core",
      "!@hexlode/core/**",
      "!@hexlode/format",
      "!@hexlode/format/**",
    ],
    message: HOST_BROWSER_BOUNDARY_MESSAGE,
  },
  { group: ["react", "react/*", "react-dom", "react-dom/*"], message: HOST_BROWSER_BOUNDARY_MESSAGE },
  { regex: "(^|/)apps/", message: HOST_BROWSER_BOUNDARY_MESSAGE },
];

const CONTRACT_BOUNDARY_MESSAGE =
  "The API contract is shared with browsers. Import only zod, @hono/zod-openapi and @hexlode/format.";

const contractImportPatterns = [
  {
    group: ["@hexlode/*", "@hexlode/*/**", "!@hexlode/format", "!@hexlode/format/**"],
    message: CONTRACT_BOUNDARY_MESSAGE,
  },
  {
    group: [
      "hono",
      "hono/*",
      "drizzle-orm",
      "drizzle-orm/*",
      "better-auth",
      "better-auth/*",
      "react",
      "react/*",
      "react-dom",
      "react-dom/*",
    ],
    message: CONTRACT_BOUNDARY_MESSAGE,
  },
  { regex: "(^|/)apps/", message: CONTRACT_BOUNDARY_MESSAGE },
];

export default defineConfig({
  lint: {
    plugins: ["eslint", "typescript", "unicorn", "oxc", "import", "react", "jsx-a11y", "vitest", "promise", "node"],
    jsPlugins: ["./tooling/vite-config/src/env-access-lint-plugin.mjs"],
    categories: {
      correctness: "error",
      suspicious: "error",
    },
    options: {
      typeAware: false,
      typeCheck: false,
    },
    env: {
      builtin: true,
      es2026: true,
    },
    ignorePatterns: sharedIgnorePatterns,
    rules: {
      eqeqeq: ["error", "always"],
      "import/no-unassigned-import": "off",
      "jsx-a11y/no-noninteractive-element-to-interactive-role": ["error", { table: ["grid"], td: ["gridcell"] }],
      "jsx-a11y/prefer-tag-over-role": "off",
      "no-console": [
        "warn",
        {
          allow: ["warn", "error"],
        },
      ],
      "no-debugger": "error",
      "no-restricted-properties": [
        "error",
        {
          object: "process",
          property: "env",
          message: "Import the validated env object of the workspace instead of reading process.env directly.",
        },
        {
          object: "Bun",
          property: "env",
          message: "Import the validated env object of the workspace instead of reading Bun.env directly.",
        },
        {
          object: "Deno",
          property: "env",
          message: "Import the validated env object of the workspace instead of reading Deno.env directly.",
        },
      ],
      "prefer-const": "error",
      "promise/always-return": "off",
      "react/no-unstable-nested-components": "off",
      "react/react-in-jsx-scope": "off",
      "typescript/consistent-return": "off",
      "typescript/await-thenable": "error",
      "typescript/consistent-type-imports": [
        "error",
        {
          prefer: "type-imports",
          fixStyle: "inline-type-imports",
        },
      ],
      "typescript/method-signature-style": ["error", "property"],
      "typescript/no-explicit-any": "error",
      "typescript/no-floating-promises": "error",
      "typescript/no-import-type-side-effects": "error",
      "typescript/no-misused-promises": "error",
      "typescript/no-non-null-assertion": "error",
      "typescript/no-unsafe-type-assertion": "off",
      "typescript/require-array-sort-compare": "off",
      "typescript/no-unused-vars": [
        "error",
        {
          vars: "all",
          varsIgnorePattern: "^_",
          args: "after-used",
          argsIgnorePattern: "^_",
        },
      ],
      "typescript/require-await": "error",
      "typescript/restrict-template-expressions": [
        "error",
        {
          allowNumber: true,
          allowBoolean: true,
          allowNullish: true,
        },
      ],
      "typescript/switch-exhaustiveness-check": "error",
      "unicorn/no-abusive-eslint-disable": "error",
      "vitest/expect-expect": "off",
      "vitest/no-conditional-expect": "off",
      "vitest/require-mock-type-parameters": "off",
      "vitest/require-to-throw-message": "off",
      // Vitest's expect takes an optional message as its second argument.
      "vitest/valid-expect": ["error", { maxArgs: 2 }],
      "hexlode-env/no-import-meta-env": "error",
      "no-restricted-imports": ["error", { patterns: vitestImportPatterns }],
    },
    overrides: [
      {
        files: [
          "**/env.ts",
          "**/env.mts",
          "**/env.cts",
          "**/env.js",
          "**/env.mjs",
          "**/env.cjs",
          "**/env.server.ts",
          "**/env.server.mts",
          "**/env.client.ts",
          "**/env.client.mts",
        ],
        rules: {
          "no-restricted-properties": "off",
          "hexlode-env/no-import-meta-env": "off",
        },
      },
      {
        // These read the environment at request time or in standalone scripts, before env.ts is
        // loaded or outside the app. Move each behind env.ts when it next changes.
        files: [
          "apps/web/scripts/seo-build.tsx",
          "apps/web/src/lib/__tests__/production-app.ts",
          "apps/web/src/features/offline/register.ts",
          "apps/web/src/features/usage/public-config.ts",
          "apps/web/src/features/usage/usage.ts",
          "apps/web/src/routes/__root.tsx",
          "apps/web/src/routes/api/health.ts",
          "apps/web/src/routes/robots*txt.ts",
        ],
        rules: {
          "no-restricted-properties": "off",
          "hexlode-env/no-import-meta-env": "off",
        },
      },
      {
        files: ["apps/*/scripts/**/*", "packages/*/script/**/*", "packages/*/scripts/**/*"],
        rules: {
          "no-console": "off",
        },
      },
      {
        files: ["apps/web/**/*", "packages/drop/**/*", "packages/host-browser/**/*"],
        plugins: ["react", "jsx-a11y"],
        env: {
          browser: true,
          serviceworker: true,
          worker: true,
        },
      },
      {
        files: ["apps/web/**/*", "packages/drop/**/*"],
        rules: {
          "react/only-export-components": [
            "error",
            {
              allowConstantExport: true,
            },
          ],
          "no-restricted-imports": [
            "error",
            {
              paths: clientRestrictedImportPaths,
              patterns: [...clientRestrictedImportPatterns, ...vitestImportPatterns],
            },
          ],
          "typescript/array-type": "off",
          "typescript/only-throw-error": [
            "error",
            {
              allow: [
                {
                  from: "package",
                  name: ["Redirect", "AnyRedirect", "ResolvedRedirect"],
                  package: "@tanstack/router-core",
                },
                {
                  from: "package",
                  name: "NotFoundError",
                  package: "@tanstack/router-core",
                },
              ],
            },
          ],
        },
      },
      {
        files: WEB_SERVER_FILES,
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: clientRestrictedImportPaths.filter((path) => !serverReportsImportPaths.includes(path)),
              patterns: [...clientRestrictedImportPatterns, ...vitestImportPatterns],
            },
          ],
        },
      },
      {
        files: [
          "apps/web/src/routes/**/*.{ts,tsx}",
          "apps/web/src/integrations/**/*.{ts,tsx}",
          "apps/web/src/**/__tests__/**/*.{ts,tsx}",
        ],
        rules: {
          "react/only-export-components": "off",
        },
      },
      {
        files: [
          "apps/api/**/*",
          "packages/database/**/*",
          "packages/auth/**/*",
          "packages/server-reports/**/*",
          "packages/testing/**/*",
        ],
        env: {
          node: true,
        },
        globals: {
          AsyncDisposableStack: "readonly",
          DisposableStack: "readonly",
          SuppressedError: "readonly",
        },
      },
      {
        files: ["packages/*/src/**/*"],
        rules: {
          "no-restricted-imports": [
            "error",
            { paths: appImportPaths, patterns: [...appImportPatterns, ...vitestImportPatterns] },
          ],
        },
      },
      {
        files: ["packages/drop/src/**/*"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: [...clientRestrictedImportPaths, ...appImportPaths],
              patterns: [...clientRestrictedImportPatterns, ...appImportPatterns, ...vitestImportPatterns],
            },
          ],
        },
      },
      {
        files: ["packages/format/src/**/*"],
        rules: {
          "no-restricted-imports": [
            "error",
            { paths: appImportPaths, patterns: [...formatImportPatterns, ...vitestImportPatterns] },
          ],
        },
      },
      {
        files: ["packages/core/src/**/*"],
        rules: {
          "no-restricted-imports": [
            "error",
            { paths: appImportPaths, patterns: [...coreImportPatterns, ...vitestImportPatterns] },
          ],
        },
      },
      {
        files: ["packages/host-browser/src/**/*"],
        rules: {
          "no-restricted-imports": [
            "error",
            { paths: appImportPaths, patterns: [...hostBrowserImportPatterns, ...vitestImportPatterns] },
          ],
        },
      },
      {
        files: ["packages/api-contract/src/**/*"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: [{ name: "pg" }, { name: "bun" }, ...appImportPaths],
              patterns: [...contractImportPatterns, ...vitestImportPatterns],
            },
          ],
        },
      },
      {
        files: ["**/vite.config.*", "**/vitest.config.*"],
        rules: {
          "no-restricted-imports": ["error", { patterns: [...viteImportPatterns, ...vitestImportPatterns] }],
        },
      },
    ],
  },
  fmt: {
    importOrder: [
      "<TYPES>",
      "^(react/(.*)$)|^(react$)|^(react-native(.*)$)",
      "^(next/(.*)$)|^(next$)",
      "^(expo(.*)$)|^(expo$)",
      "<THIRD_PARTY_MODULES>",
      "",
      "<TYPES>^@hexlode",
      "^@hexlode/(.*)$",
      "",
      "<TYPES>^#",
      "^#",
      "",
      "<TYPES>^[.|..|~]",
      "^~/",
      "^[../]",
      "^[./]",
    ],
    tabWidth: 2,
    semi: true,
    singleQuote: false,
    trailingComma: "all",
    arrowParens: "always",
    bracketSpacing: true,
    bracketSameLine: false,
    printWidth: 120,
    endOfLine: "lf",
    importOrderParserPlugins: ["typescript", "jsx", "decorators-legacy"],
    importOrderTypeScriptVersion: "7.0.2",
    sortPackageJson: false,
    sortTailwindcss: {
      functions: ["cn", "cva"],
    },
    ignorePatterns: [
      ...sharedIgnorePatterns,
      "pnpm-lock.yaml",
      "CHANGELOG.md",
      ".release-please-manifest.json",
      "apps/web/src/styles.css",
      "apps/web/src/features/theme/hexlode-theme.css",
      "**/__tests__/fixtures/**",
    ],
  },
});
