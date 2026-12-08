import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import type { HubPipelineVisibility } from "../enums/hub";
import { user } from "./auth";
import { bytea } from "./bytea";

/**
 * A pipeline published to the Hub. `pipeline` holds the whole `.hexlode` file, migrated to the
 * current version and checked by `@hexlode/format` before it is written. It is the one source of
 * truth for the graph, the tool and the custom nodes the pipeline needs; lists read whether it is a
 * tool and how many nodes it has from the file.
 *
 * `star_count` counts the `hub_star` rows of the pipeline. A trigger on `hub_star` keeps it in step
 * (migration 0002), so stars removed with a deleted user lower it too.
 */
export const hubPipeline = pgTable(
  "hub_pipeline",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description").default("").notNull(),
    pipeline: jsonb("pipeline").$type<Record<string, unknown>>().notNull(),
    visibility: text("visibility").$type<HubPipelineVisibility>().default("public").notNull(),
    forkOf: uuid("fork_of").references((): AnyPgColumn => hubPipeline.id, { onDelete: "set null" }),
    starCount: integer("star_count").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table) => [
    index("hub_pipeline_owner_idx").on(table.ownerId),
    index("hub_pipeline_fork_of_idx").on(table.forkOf),
    index("hub_pipeline_created_idx").on(table.createdAt, table.id),
    index("hub_pipeline_stars_idx").on(table.starCount, table.createdAt, table.id),
    index("hub_pipeline_title_trgm_idx").using("gin", table.title.op("gin_trgm_ops")),
    index("hub_pipeline_description_trgm_idx").using("gin", table.description.op("gin_trgm_ops")),
    check("hub_pipeline_visibility_check", sql`${table.visibility} in ('public', 'unlisted')`),
    check("hub_pipeline_star_count_nonnegative", sql`${table.starCount} >= 0`),
    check("hub_pipeline_slug_format", sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check("hub_pipeline_title_length", sql`char_length(${table.title}) between 1 and 80`),
    check("hub_pipeline_description_length", sql`char_length(${table.description}) <= 500`),
  ],
);

/** One user's star on one Hub pipeline. `hub_pipeline.star_count` counts these rows. */
export const hubStar = pgTable(
  "hub_star",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    pipelineId: uuid("pipeline_id")
      .notNull()
      .references(() => hubPipeline.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.pipelineId] }), index("hub_star_pipeline_idx").on(table.pipelineId)],
);

/**
 * A custom node: a WebAssembly module addressed by the SHA-256 of its bytes. The manifest is what
 * the uploader declared; `manifest_verified` stays false until the module itself is checked. An
 * archived node leaves the lists but stays readable by its hash, so pipelines that use it still run.
 */
export const hubNode = pgTable(
  "hub_node",
  {
    sha256: text("sha256").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    version: text("version").notNull(),
    description: text("description").default("").notNull(),
    manifest: jsonb("manifest").$type<Record<string, unknown>>().notNull(),
    manifestVerified: boolean("manifest_verified").default(false).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    module: bytea("module").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table) => [
    index("hub_node_owner_idx").on(table.ownerId),
    index("hub_node_created_idx").on(table.createdAt, table.sha256),
    index("hub_node_name_trgm_idx").using("gin", table.name.op("gin_trgm_ops")),
    check("hub_node_sha256_format", sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
    check("hub_node_size_bytes_range", sql`${table.sizeBytes} between 1 and 4194304`),
  ],
);

export const hubPipelineRelations = relations(hubPipeline, ({ one, many }) => ({
  owner: one(user, { fields: [hubPipeline.ownerId], references: [user.id] }),
  stars: many(hubStar),
}));

export const hubStarRelations = relations(hubStar, ({ one }) => ({
  user: one(user, { fields: [hubStar.userId], references: [user.id] }),
  pipeline: one(hubPipeline, { fields: [hubStar.pipelineId], references: [hubPipeline.id] }),
}));

export const hubNodeRelations = relations(hubNode, ({ one }) => ({
  owner: one(user, { fields: [hubNode.ownerId], references: [user.id] }),
}));
