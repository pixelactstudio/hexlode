import {
  hubPipelinesArchiveRoute,
  hubPipelinesCreateRoute,
  hubPipelinesForkRoute,
  hubPipelinesGetRoute,
  hubPipelinesListRoute,
  hubPipelinesStarRoute,
  hubPipelinesUnstarRoute,
  hubPipelinesUpdateRoute,
} from "@hexlode/api-contract/hub/hub-pipelines.contract";
import { HubPipelinePageSchema, HubPipelineStarSchema } from "@hexlode/api-contract/hub/hub-pipelines.responses";
import type { Database } from "@hexlode/database/client";

import { NotFoundError, UnauthorizedError } from "../../lib/errors";
import { createRouter, defineRoute, implementRoute } from "../../lib/hono";
import { requireCaller, requirePrincipal } from "../../middleware/principal";
import {
  archivePipeline,
  forkPipeline,
  insertPipeline,
  starPipeline,
  unstarPipeline,
  updatePipeline,
} from "./hub-pipelines.commands";
import { presentPipeline, presentPipelineSummary } from "./hub-pipelines.presenter";
import { findPipelineDetail, findReadablePipeline, listPipelines } from "./hub-pipelines.queries";
import { storablePipelineFile } from "./pipeline-file";

const listRoute = implementRoute(hubPipelinesListRoute, [] as const);
const getRoute = implementRoute(hubPipelinesGetRoute, [] as const);
const createRoute = implementRoute(hubPipelinesCreateRoute, [requireCaller] as const);
const updateRoute = implementRoute(hubPipelinesUpdateRoute, [requireCaller] as const);
const archiveRoute = implementRoute(hubPipelinesArchiveRoute, [requireCaller] as const);
const starRoute = implementRoute(hubPipelinesStarRoute, [requireCaller] as const);
const unstarRoute = implementRoute(hubPipelinesUnstarRoute, [requireCaller] as const);
const forkRoute = implementRoute(hubPipelinesForkRoute, [requireCaller] as const);

export function createHubPipelineRoutes(database: Database) {
  async function presentById(id: string, callerId: string | null) {
    const row = await findPipelineDetail(database, id, callerId);
    if (!row) throw new NotFoundError("Pipeline");
    return presentPipeline(row, callerId);
  }

  return createRouter().openapiRoutes([
    defineRoute(listRoute, async (c) => {
      const query = c.req.valid("query");
      const callerId = c.get("principal")?.userId ?? null;
      if (query.scope === "mine" && !callerId) throw new UnauthorizedError();
      const page = await listPipelines(database, query, callerId);
      return c.json(
        HubPipelinePageSchema.parse({
          items: page.rows.map((row) => presentPipelineSummary(row, callerId)),
          nextCursor: page.nextCursor,
        }),
        200,
      );
    }),

    defineRoute(getRoute, async (c) => {
      const { slug } = c.req.valid("param");
      const callerId = c.get("principal")?.userId ?? null;
      const readable = await findReadablePipeline(database, slug, callerId);
      if (!readable) throw new NotFoundError("Pipeline");
      return c.json(await presentById(readable.id, callerId), 200);
    }),

    defineRoute(createRoute, async (c) => {
      const caller = requirePrincipal(c.get("principal"));
      const body = c.req.valid("json");
      const id = await insertPipeline(database, {
        ownerId: caller.userId,
        title: body.title,
        description: body.description,
        visibility: body.visibility,
        pipeline: await storablePipelineFile(database, body.pipeline),
      });
      return c.json(await presentById(id, caller.userId), 201);
    }),

    defineRoute(updateRoute, async (c) => {
      const caller = requirePrincipal(c.get("principal"));
      const id = await updatePipeline(database, c.req.valid("param").slug, caller.userId, c.req.valid("json"));
      return c.json(await presentById(id, caller.userId), 200);
    }),

    defineRoute(archiveRoute, async (c) => {
      const caller = requirePrincipal(c.get("principal"));
      const id = await archivePipeline(database, c.req.valid("param").slug, caller.userId);
      return c.json(await presentById(id, caller.userId), 200);
    }),

    defineRoute(starRoute, async (c) => {
      const caller = requirePrincipal(c.get("principal"));
      const state = await starPipeline(database, c.req.valid("param").slug, caller.userId);
      return c.json(HubPipelineStarSchema.parse(state), 200);
    }),

    defineRoute(unstarRoute, async (c) => {
      const caller = requirePrincipal(c.get("principal"));
      const state = await unstarPipeline(database, c.req.valid("param").slug, caller.userId);
      return c.json(HubPipelineStarSchema.parse(state), 200);
    }),

    defineRoute(forkRoute, async (c) => {
      const caller = requirePrincipal(c.get("principal"));
      const id = await forkPipeline(database, c.req.valid("param").slug, caller.userId, c.req.valid("json"));
      return c.json(await presentById(id, caller.userId), 201);
    }),
  ]);
}
