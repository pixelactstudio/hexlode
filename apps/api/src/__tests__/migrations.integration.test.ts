import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { sql } from "@hexlode/database";
import { db } from "@hexlode/database/client";
import { env } from "@hexlode/database/env";
import { MIGRATIONS_FOLDER, migrateDatabase } from "@hexlode/database/migrate";

/** The migrations drizzle-kit generated, in order. */
const journal = JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, "meta/_journal.json"), "utf8")) as {
  entries: { tag: string }[];
};

describe("the migrations", () => {
  it("are each recorded once, and applying them again at the next start changes nothing", async () => {
    await migrateDatabase(env.DATABASE_URL);
    const applied = await db.execute<{ count: string }>(
      sql`select count(*)::text as count from drizzle.__drizzle_migrations`,
    );
    expect(journal.entries.length).toBeGreaterThan(0);
    expect(Number(applied.rows[0]?.count)).toBe(journal.entries.length);
  });

  it("enable trigram search and create its indexes", async () => {
    const extensions = await db.execute<{ extname: string }>(sql`select extname from pg_extension`);
    expect(extensions.rows.map((row) => row.extname)).toContain("pg_trgm");

    const indexes = await db.execute<{ indexname: string }>(
      sql`select indexname from pg_indexes where schemaname = 'public' and indexname like '%trgm%'`,
    );
    expect(indexes.rows.map((row) => row.indexname).toSorted()).toEqual([
      "hub_node_name_trgm_idx",
      "hub_pipeline_description_trgm_idx",
      "hub_pipeline_title_trgm_idx",
    ]);
  });

  it("refuse rows the checks forbid", async () => {
    await expect(
      db.execute(sql`insert into rate_limit (key, window_start, count) values ('x', now(), 0)`),
    ).rejects.toThrow();
    await expect(
      db.execute(
        sql`insert into "user" (id, name, email, email_verified, created_at, updated_at) values ('check-user', 'C', 'check@example.com', true, now(), now())`,
      ),
    ).resolves.toBeDefined();
    await expect(
      db.execute(
        sql`insert into hub_pipeline (slug, owner_id, title, pipeline, visibility) values ('ok-slug', 'check-user', 'T', '{}', 'private')`,
      ),
    ).rejects.toThrow();
    await expect(
      db.execute(
        sql`insert into hub_pipeline (slug, owner_id, title, pipeline) values ('Bad Slug', 'check-user', 'T', '{}')`,
      ),
    ).rejects.toThrow();
  });
});
