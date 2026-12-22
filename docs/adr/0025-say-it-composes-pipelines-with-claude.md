# Say it composes pipelines with Claude

> Superseded (2026-12-22) by [ADR 0031](./0031-a-helper-website-not-a-platform.md): Say it was removed with accounts and the API.

Say it turns a description of an image job into a pipeline. The API serves it as
`POST /v1/compose`: a signed-in caller sends a prompt, and optionally the pipeline file to change,
and gets back a pipeline file of the current version with a one or two sentence summary of what it
does or what changed. Claude composes the pipeline from the built-in nodes, and the API checks the
answer with `@hexlode/format` before anyone sees it. The route is off unless the server has
`ANTHROPIC_API_KEY`; without it the route answers 404 and the OpenAPI document still describes it.

## Decisions and reasons

- **The model can only answer with a pipeline.** Each request uses structured outputs
  (`output_config.format`) with one JSON Schema: a name, a summary, nodes, connections and an
  optional tool. Node types are an enum of the built-in catalogue, so custom nodes and invented types
  cannot appear. Each node's settings travel as a JSON object in a string, because the settings
  differ per node type and structured outputs need closed objects; the API parses them with the
  node's own schema. There are no tools, so the model has nothing to call.
- **The format decides, not the model.** An answer becomes a file only after every node's settings
  parse with its schema, the format's parser opens the file (ports, ids, loops, pins), there is one
  Files node and every other node has a connection into it, and item types fit along every
  connection, followed from the Files node as the engines do. An invalid answer goes back to the
  model once with the reasons; a second invalid answer is a 503 `COMPOSE_FAILED`. The model never
  places nodes: nodes the current pipeline had keep their place, and new ones go in columns by
  their depth.
- **The request is data.** The system prompt holds the rules and the whole node catalogue (types,
  descriptions, ports, accepted item types, defaults and settings JSON Schemas). The caller's prompt
  and pipeline go in the user turn as one JSON object, which the system prompt names as data and
  never instructions.
- **One cached prefix.** The system prompt and the answer schema are built from the catalogue alone,
  so every call sends the same bytes and the prompt cache serves them; only the user turn changes.
- **Claude Opus 5.5 by default**, at medium effort with adaptive thinking, because composing is
  planning against a catalogue rather than a long task. `COMPOSE_MODEL` may pick Claude Sonnet 5.5
  or Claude Fable 5.2 instead; each supports structured outputs, effort and server-side refusal
  fallbacks, which every request turns on so that a declined request is retried on another model
  by the API.
- **Everything is bounded.** The prompt is at most 2000 characters, the pipeline sent along at most
  64 KB and 60 nodes, an answer at most 16,000 output tokens, one model call 70 seconds with one SDK
  retry, and the whole request 150 seconds. Bun's idle timeout is raised to 180 seconds so that it
  outlasts the slowest compose.
- **A daily quota per user.** Each user may send 30 compose prompts a day, counted across their
  session and API keys, in daily windows of the same `rate_limit` table that holds the request
  limits. Quota keys start with `quota:`, and the sweep keeps their windows for a day instead of a
  minute. A prompt counts once its body is valid, whether or not composing succeeds, since the
  model was used. The 429 carries `Retry-After` until midnight UTC.
- **Logs carry counts and timings only**: attempts, refused answers, tokens (cache reads and writes
  included), node counts, the prompt's length and the duration. Never the prompt, the pipeline or
  the model's text.

## Consequences

- The API depends on `@anthropic-ai/sdk` and on `@hexlode/format`, and the contract package on
  `@hexlode/format` for the pipeline file schemas of the compose route.
- Pipelines that use custom nodes cannot be changed with Say it yet; the route answers 400
  `CUSTOM_NODES_UNSUPPORTED`.
- The check that item types fit along connections lives in the API's compose module. The browser
  engine has its own in `@hexlode/core`; both follow the catalogue's `accepts` and `produces`, and
  the check belongs in the format once a second server feature needs it.
- Each compose costs one or two model calls, which the quota bounds per user. A deployment that
  needs a different daily budget changes `COMPOSE_PROMPTS_PER_USER_PER_DAY`.
