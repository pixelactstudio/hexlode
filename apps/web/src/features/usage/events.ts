/**
 * Every analytics event and the properties it may carry. Properties are limited to counts,
 * timings, node types, settings and error codes. The privacy page lists this catalogue.
 */
import { z } from 'zod'

import { CUSTOM_NODE_TYPE } from '@hexlode/format'

import { COLOUR_MODES } from '#/features/theme/constants'

const count = z.number().int().nonnegative()
const code = z.string().regex(/^[a-z0-9_]{1,40}$/)
/** A node type. Every custom node counts as `custom`: its module's hash says nothing about use. */
const nodeType = z.preprocess(
  (value) => (typeof value === 'string' && CUSTOM_NODE_TYPE.test(value) ? 'custom' : value),
  z.string().regex(/^[a-z0-9.-]{1,40}$/),
)
export const SURFACES = ['quick-tool', 'pipeline-tool', 'built-in-tool', 'studio', 'autopilot'] as const
const surface = z.enum(SURFACES)
/** A built-in tool's slug, as in `/tools/<slug>`. */
const builtInTool = z.string().regex(/^[a-z0-9-]{1,40}$/)
export const QUICK_TOOLS = [
  'convert',
  'compress',
  'resize',
  'crop',
  'rotate',
  'strip-metadata',
] as const
const tool = z.enum(QUICK_TOOLS)
const settingValue: z.ZodType<unknown> = z.lazy(() =>
  z.union([
    z.number(),
    z.boolean(),
    z.string().regex(/^[a-z0-9.:-]{0,24}$/i),
    z.array(settingValue),
    z.record(z.string(), settingValue),
  ]),
)
const shape = z
  .object({
    nodeCount: count,
    connectionCount: count,
    nodeTypes: z.array(nodeType),
    nodes: z.array(
      z.object({ type: nodeType, settings: z.record(z.string(), settingValue) }).strict(),
    ),
  })
  .strict()

export const EVENTS = {
  page_viewed: {
    description: 'A page was opened.',
    properties: z
      .object({
        page: z.enum([
          'home',
          'quick-tool',
          'pipeline-tool',
          'built-in-tool',
          'studio',
          'privacy',
          'hub',
          'hub-pipeline',
          'account',
          'autopilot',
        ]),
        tool: tool.optional(),
        builtInTool: builtInTool.optional(),
      })
      .strict(),
  },
  files_added: {
    description: 'Files were added: how many were accepted and refused, and why.',
    properties: z
      .object({ surface, accepted: count, refused: count, refusalCodes: z.array(code) })
      .strict(),
  },
  run_started: {
    description:
      'A run started: the pipeline shape and settings, the item count, the estimate and, for a saved pipeline, how many times it has run.',
    properties: z
      .object({
        surface,
        tool: tool.optional(),
        builtInTool: builtInTool.optional(),
        itemCount: count,
        workers: count,
        estimatedEncodes: count,
        estimatedSeconds: z.number().nonnegative(),
        pipeline: shape,
        pipelineRuns: count.optional(),
      })
      .strict(),
  },
  run_finished: {
    description:
      'A run finished: its status, counts of processed, skipped, cached and failed items, failure and warning codes, bytes and duration.',
    properties: z
      .object({
        surface,
        tool: tool.optional(),
        builtInTool: builtInTool.optional(),
        status: z.enum(['complete', 'cancelled', 'failed']),
        itemCount: count,
        processed: count,
        skipped: count,
        failed: count,
        cached: count,
        durationMs: z.number().nonnegative(),
        inputBytes: count,
        outputBytes: count,
        failureCodes: z.array(code),
        warningCodes: z.array(code),
      })
      .strict(),
  },
  delivery_downloaded: {
    description: 'A delivery was downloaded or saved to a folder: file count and bytes.',
    properties: z
      .object({
        surface,
        destination: z.enum(['zip', 'folder', 'file']),
        automatic: z.boolean(),
        fileCount: count,
        bytes: count,
      })
      .strict(),
  },
  template_chosen: {
    description: 'A template was chosen in the Studio.',
    properties: z.object({ template: z.string().regex(/^[a-z0-9-]{1,40}$/) }).strict(),
  },
  node_added: {
    description: 'A node was added to the canvas, and how.',
    properties: z.object({ nodeType, method: z.enum(['drag', 'click', 'search']) }).strict(),
  },
  node_removed: {
    description: 'A node was removed from the canvas, and how.',
    properties: z.object({ nodeType, method: z.enum(['keyboard', 'menu', 'inspector']) }).strict(),
  },
  connection_checked: {
    description: 'A connection was made or refused: the two node types and the decision.',
    properties: z
      .object({
        sourceType: nodeType,
        targetType: nodeType,
        decision: z.enum(['ok', 'narrows', 'refused']),
      })
      .strict(),
  },
  pipeline_saved: {
    description: 'A pipeline was saved in the browser: its shape and settings.',
    properties: z.object({ pipeline: shape }).strict(),
  },
  pipeline_file: {
    description: 'A .hexlode file was exported or imported, with an error code when import failed.',
    properties: z
      .object({
        action: z.enum(['export', 'import']),
        result: z.enum(['ok', 'error']),
        nodeCount: count,
        errorCode: code.optional(),
      })
      .strict(),
  },
  pipeline_link: {
    description:
      'A pipeline link was copied or opened, or copied inside a website embed snippet, with an error code when it could not be made or read.',
    properties: z
      .object({
        action: z.enum(['copy', 'open', 'embed']),
        result: z.enum(['ok', 'error']),
        nodeCount: count,
        errorCode: code.optional(),
      })
      .strict(),
  },
  pipeline_composed: {
    description:
      'Describe in the Studio asked the API to compose a pipeline: whether it worked, the node counts before and after, how long it took and an error code. Never the description.',
    properties: z
      .object({
        result: z.enum(['ok', 'error', 'cancelled']),
        currentNodeCount: count,
        nodeCount: count,
        durationMs: z.number().nonnegative(),
        errorCode: code.optional(),
      })
      .strict(),
  },
  tool_pin: {
    description: 'A setting was pinned to or unpinned from a pipeline’s tool in the Studio: the node type.',
    properties: z.object({ action: z.enum(['pin', 'unpin']), nodeType }).strict(),
  },
  tool_page: {
    description:
      'A pipeline’s tool was shared or removed in the Studio, or opened in tool mode: how many settings it pins.',
    properties: z
      .object({
        action: z.enum(['share', 'remove', 'open']),
        pinnedCount: count,
        source: z.enum(['link', 'saved']).optional(),
      })
      .strict(),
  },
  autopilot_rule: {
    description: 'An Autopilot rule was added, removed, paused or resumed, or its folders were allowed again.',
    properties: z
      .object({ action: z.enum(['add', 'remove', 'pause', 'resume', 'allow']), ruleCount: count })
      .strict(),
  },
  autopilot_pass: {
    description:
      'An Autopilot rule found new or changed files and ran its pipeline on them: file counts, written outputs and an error code.',
    properties: z
      .object({
        fileCount: count,
        tooLarge: count,
        written: count,
        failed: count,
        errorCode: code.optional(),
      })
      .strict(),
  },
  sample_chosen: {
    description: 'A sample image was chosen for live previews.',
    properties: z.object({ source: z.enum(['first-file', 'picked']) }).strict(),
  },
  step_cache_changed: {
    description: 'The step cache budget was changed or the cache was cleared.',
    properties: z
      .object({ action: z.enum(['budget', 'clear']), budgetGigabytes: z.number().optional() })
      .strict(),
  },
  engine_unavailable: {
    description:
      'A page could not run the engine: it was opened over plain HTTP, or the browser lacks Web Workers or the Origin Private File System.',
    properties: z.object({ reason: z.enum(['insecure', 'unsupported']) }).strict(),
  },
  hub_listed: {
    description:
      'A page of Hub pipelines was loaded: the sort, whether a search was used (not its words), whether it was a later page, how many came back, and how long it took.',
    properties: z
      .object({
        sort: z.enum(['stars', 'recent']),
        searched: z.boolean(),
        more: z.boolean(),
        resultCount: count,
        durationMs: z.number().nonnegative(),
        errorCode: code.optional(),
      })
      .strict(),
  },
  hub_action: {
    description:
      'A Hub pipeline was published, starred, unstarred, forked or opened in the Studio or as a tool, with its node count and an error code when it failed.',
    properties: z
      .object({
        action: z.enum(['publish', 'star', 'unstar', 'fork', 'open_studio', 'open_tool']),
        result: z.enum(['ok', 'error']),
        nodeCount: count,
        visibility: z.enum(['public', 'unlisted']).optional(),
        errorCode: code.optional(),
      })
      .strict(),
  },
  account_action: {
    description:
      'Someone signed in or out, added a passkey, or created or revoked an API key, with the sign-in method and an error code when it failed.',
    properties: z
      .object({
        action: z.enum(['sign_in', 'sign_out', 'add_passkey', 'create_key', 'revoke_key']),
        method: z.enum(['github', 'google', 'passkey']).optional(),
        result: z.enum(['ok', 'error']),
        errorCode: code.optional(),
      })
      .strict(),
  },
  custom_node_action: {
    description:
      'A custom node was uploaded to the Hub or archived: the module size, its setting count, how long the upload took and an error code when it failed. Never its name or hash.',
    properties: z
      .object({
        action: z.enum(['upload', 'archive']),
        result: z.enum(['ok', 'error']),
        sizeBytes: count.optional(),
        settingCount: count.optional(),
        durationMs: z.number().nonnegative().optional(),
        errorCode: code.optional(),
      })
      .strict(),
  },
  colour_mode_changed: {
    description: 'The colour mode was changed.',
    properties: z.object({ mode: z.enum(COLOUR_MODES) }).strict(),
  },
} as const

export type AnalyticsEventName = keyof typeof EVENTS
export type EventProperties<E extends AnalyticsEventName> = z.input<
  (typeof EVENTS)[E]['properties']
>
export type PipelineShape = z.infer<typeof shape>
