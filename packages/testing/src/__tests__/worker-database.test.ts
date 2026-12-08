import { describe, expect, it } from "vite-plus/test";

import {
  assignWorkerDatabase,
  quoteIdentifier,
  TEMPLATE_DATABASE_URL_VARIABLE,
  workerDatabaseUrl,
} from "../worker-database";

describe("workerDatabaseUrl", () => {
  it("names the worker database after the template and the process", () => {
    const url = workerDatabaseUrl(new URL("postgres://user:pass@localhost:5432/test?sslmode=disable"), 4242);
    expect(url.toString()).toBe("postgres://user:pass@localhost:5432/test_worker_4242?sslmode=disable");
  });
});

describe("quoteIdentifier", () => {
  it("doubles embedded quotes", () => {
    expect(quoteIdentifier('a"b')).toBe('"a""b"');
  });
});

describe("assignWorkerDatabase", () => {
  it("refuses to run without the global setup", async () => {
    await expect(assignWorkerDatabase({}, 1)).rejects.toThrow(TEMPLATE_DATABASE_URL_VARIABLE);
  });

  it("does nothing when the process already uses its database", async () => {
    const environment = {
      [TEMPLATE_DATABASE_URL_VARIABLE]: "postgres://u:p@127.0.0.1:1/test",
      DATABASE_URL: "postgres://u:p@127.0.0.1:1/test_worker_7",
    };
    await assignWorkerDatabase(environment, 7);
    expect(environment.DATABASE_URL).toBe("postgres://u:p@127.0.0.1:1/test_worker_7");
  });
});
