# MCP lives in the CLI

Agents use Hexlode pipelines through `hexlode mcp`, a Model Context Protocol server inside the
`hexlode` binary. It speaks JSON-RPC on stdin and stdout with the official Rust SDK (`rmcp`, its
server and stdio transport only) and serves four tools:

- `list_nodes`: every node type, whether this build runs it, its default settings and a JSON Schema
  of its settings inferred from those defaults.
- `validate_pipeline`: checks a pipeline given as `.hexlode` text or a pipeline link.
- `run_pipeline`: runs a pipeline over image files and folders into an output folder, and returns
  the delivered files, warnings, failures and refused inputs and files.

Both pipeline tools take `customNodes`, the paths of the custom node modules a pipeline needs
([ADR 0023](./0023-custom-nodes-are-sandboxed-webassembly.md)).

- `inspect_image`: format, stored and displayed size, orientation, transparency and a metadata
  summary of one image.

The tools call the same functions as `hexlode run`, `validate`, `nodes` and `inspect`, so a tool
result is the JSON those commands print with `--json`, and a failure carries the same code and exit
class.

## Why the CLI and not the API

- **The files are on the agent's machine.** Coding agents and desktop assistants work on local
  folders. A local server reads and writes them in place; the runs API would need every image
  uploaded and every result downloaded, and is off unless a server enables it (ADR 0024).
- **No account, key or network.** A local process needs no API key, sends no image anywhere, and
  works offline, which keeps the browser's promise of on-device processing for agents too.
- **One binary to install.** The CLI already carries the native engine. stdio is the transport
  every MCP client supports for local servers, so `hexlode mcp` is one line in a client's settings.
- **The API can add a remote MCP endpoint later** over the same tools, for agents without a local
  machine, without changing what local agents use.

## The security model

The client is an agent acting on text it was given, so the server treats every argument as
untrusted.

- **Allowed folders only.** `--allow <folder>` names the folders the tools may read and write;
  without one, `run_pipeline` and `inspect_image` refuse every path. Each path must be absolute. It
  is made canonical, following symbolic links, and must then lie inside an allowed folder, so `..`
  and links that lead out are refused. A missing path is judged by the nearest folder above it
  that exists, so the answer does not tell whether a path outside exists.
- **Output stays put.** The output folder is checked before it is created and again after, so a
  link swapped in meanwhile is caught. Delivery then follows the rules of `hexlode run`: files are
  staged inside the folder, links are never followed, and existing files are kept unless the call
  asks to overwrite.
- **Custom node modules are files the agent names, or nothing.** `customNodes` paths are checked
  like every other path, and each module must hash to the SHA-256 the pipeline lists. The server
  downloads nothing unless the person who started it gave `--hub URL`; it does not read
  `HEXLODE_HUB_URL`, so an agent's environment cannot turn downloads on.
- **Pipelines are text, never paths.** A pipeline arrives as `.hexlode` text or a link and is
  checked by `hexlode-format` with the browser's limits. Folders inside inputs are walked without
  following links or reading hidden files.
- **Bounded calls.** A call names at most 1000 paths and runs at most 1000 files, within a 2 GB
  memory budget and the item limits of the engine. Every call ends at the server's time limit
  (`--timeout`, ten minutes by default); a run that times out or is cancelled by the client stops
  at its next node and reports what it delivered. Runs hold every work slot, so they never overlap,
  and an inspection holds one.
- **stdout is the protocol.** Nothing else is printed on stdout; errors go to stderr.

## Costs

- Each agent machine needs the `hexlode` binary, and a client has to be told which folders to
  allow.
- The settings schemas carry types and defaults but not the limits and choices the format checks,
  so a pipeline an agent writes can still be refused; `validate_pipeline` says why.
- The server answers one run at a time.
- `rmcp` releases often and changes between major versions. The CLI uses only its server
  handler, its model types and the stdio transport, without macros, to keep upgrades small.
