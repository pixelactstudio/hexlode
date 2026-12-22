# Server runs are opt-in

> Superseded (2026-12-22) by [ADR 0031](./0031-a-helper-website-not-a-platform.md): server runs were removed with the API.

The API can run a pipeline on the server: `POST /v1/runs` takes a `.hexlode` file and images as a
multipart body and answers a zip of the delivered files with a `report.json`. It runs them through
the native engine ([ADR 0020](./0020-a-native-engine-in-rust-held-to-the-browser-engine-by-conformance-cases.md)),
loaded into the API process as a Node-API library built from `crates/hexlode-napi`. The route is off
unless `HEXLODE_RUNS_ENABLED=true`: until then it answers 404 in the error envelope, and the
OpenAPI document still describes it. A caller needs a signed-in session or an API key.

## The limits

| Limit                      | Value                             | Where                                              |
| -------------------------- | --------------------------------- | -------------------------------------------------- |
| Images per run             | 20                                | `@hexlode/api-contract/runs/runs.constants`        |
| Bytes per image            | 25 MB                             | same                                               |
| Bytes per run              | 100 MB, plus the pipeline file    | same, and the body limit                           |
| Pixels per image           | 50 million                        | same, checked by the engine from the file's header |
| Run time                   | 60 seconds                        | same, enforced by the engine                       |
| Runs per user per hour     | 60                                | same, counted in the `rate_limit` table            |
| Runs per process at once   | 2                                 | `apps/api/src/constants.ts`                        |
| Runs per user at once      | 1                                 | same                                               |
| Threads and memory per run | 2 threads, 1 GB of decoded pixels | same                                               |

The binding checks every argument again with ceilings of its own (counts, sizes, names, numbers and
the pipeline), so a bug in the API cannot hand the engine an unbounded run.

## Why

- **Cost lands on whoever hosts the API.** The browser and the CLI run pipelines on the user's own
  machine for free; a server run spends the host's CPU, memory and bandwidth. Someone who deploys
  the API for the Hub should not also open an image-processing service by accident. Turning it on
  is a decision, made with one variable.
- **Untrusted files run in the API process.** The engine decodes images from anyone with an account.
  The codecs are memory-safe Rust apart from libwebp and libdeflate, check every size before they
  allocate and catch panics ([ADR 0021](./0021-native-codecs.md)), and the binding turns any panic
  into an error rather than unwinding into Node. A host that cannot accept that risk leaves runs off.
- **In-process, not a job queue.** One request, one run, one answer keeps the API stateless and the
  self-hosted setup at web, API and Postgres. The bounded pool keeps the event loop free: each run
  takes a thread of the libuv pool, and a full pool answers 503 with `Retry-After` at once instead of
  queueing work nobody may be waiting for.
- **Pipelines are refused before any image is read.** The API reads the pipeline with
  `@hexlode/format`, the parser the app and the CLI share, and refuses node types the native engine
  does not run with 400 and their list, so nothing runs halfway.
- **Custom nodes run from the Hub's modules.** The API reads `requires.customNodes` and refuses a
  pipeline whose modules the Hub does not hold with 400 `CUSTOM_NODE_NOT_FOUND`, listing each id
  and SHA-256, before it takes a run slot. Archived nodes still run, so a pipeline that worked keeps
  working. The module bytes go to the binding with the images; it checks their count, size and
  hashes again, and a module it refuses answers 400 `INVALID_CUSTOM_NODE` with the host's code in
  `details.code` ([ADR 0023](./0023-custom-nodes-are-sandboxed-webassembly.md)). Modules run in the
  same sandbox as in the CLI, with no imports, so a module can reach nothing outside its memory.

## The abuse model

- Every run needs an account: anonymous callers get 401, and an API key cannot mint more keys
  ([ADR 0022](./0022-the-api-hono-on-bun-better-auth-and-drizzle.md)).
- Four limits stack: requests per address and per caller per minute, runs per user per hour, one
  run in progress per user, and two runs per process. The hourly limit and the run in progress
  count per user, the same for a session and every API key, so more keys buy no more runs. One
  account cannot hold every slot, and many accounts still cannot take more than the process allows.
- The run slot is taken before the body is read, and the body must state its `Content-Length`
  (411 `LENGTH_REQUIRED` otherwise), so a full pool refuses a run before parsing up to 101 MB.
- Sizes are refused in order of cost: the body limit before parsing, file sizes before reading
  bytes, the pipeline before the engine starts, and pixels from each image's header before decoding.
- Logs carry counts, sizes, timings, statuses and refusal codes, never file names, pipelines or
  messages.

## Costs

- A host that enables runs needs about 3 GB of memory for the API container: two runs of 1 GB of
  pixels each, plus the request bodies, which are held in memory and copied once into the engine.
- The answer is held in memory until it is streamed, so a run's output counts against the same
  memory. Larger jobs belong to the CLI.
- The engine checks its time limit between nodes, so one slow encode can run past 60 seconds; its
  thread stays busy until the node finishes, and the slot is held until then.
- The image builds the binding from source in a Rust stage for each architecture, which adds several
  minutes to every API image build. A failed load leaves the API serving everything else and answers
  503 `RUNS_UNAVAILABLE` to runs.
- The binding links with `-Bsymbolic` on Linux, set by its build script. rav1d's x86 assembly
  reads tables that Rust defines as `#[no_mangle]` statics with PC-relative relocations, and a
  `cdylib` exports those symbols, so without the flag the linker refuses them in a shared library.
  Binding the library's own symbols to itself keeps rav1d's assembly, and so AVIF decoding at the
  CLI's speed. Building rav1d without assembly would also link, at several times the decode time.
- The hourly limit counts attempts, so a caller who retries a 503 spends runs from the hour.
- A run with custom nodes reserves 512 MB of module memory per thread from its 1 GB budget, so it
  runs on one thread, and it reads up to 4 MB per module from the database while it holds its slot.
  Modules compile once per process and stay in a cache of 16.
