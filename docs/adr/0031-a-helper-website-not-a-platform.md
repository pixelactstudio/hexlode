# A helper website, not a platform

Hexlode is a website that helps people process images, with an SDK and a command that run the same
pipelines elsewhere. It is not a platform people publish to. The Hub, accounts, API keys, Say it
(the Describe box), server runs and custom nodes are removed, and with them the API, the database
and everything only they used. This supersedes ADRs 0006, 0022, 0023, 0024 and 0025.

What stays: the quick tools, the built-in tools, tool pages and pipeline links, the Studio,
Autopilot, `<hexlode-drop>`, the `hexlode` command with its MCP server, and the GitHub Action.

## Why

- **Nobody needed it.** Two weeks after version 4 shipped, the Hub was empty, no one could sign in
  because no provider was set up, and Say it and server runs were off.
- **It cost the most.** The API brought a second image, a PostgreSQL database with backups and
  migrations, personal data to protect, and most of the security advisories.
- **Links already share pipelines.** A pipeline link carries the whole pipeline and opens as a tool,
  with no account and nothing stored on a server.
- **Custom nodes needed the Hub.** Without a place to publish them, a second plugin system in two
  engines served no one. The built-in nodes cover the jobs people come for.

## Consequences

- Pipeline file version 2 stays. A `requires` key in an old file is ignored, and a node type
  starting `custom:` is an unknown node, reported like any other.
- The web app is the only server. It needs no database and reads only public settings. ADR 0032
  later made it static files.
- The API and its database in production outlive this change until the maintainer deletes them. The
  web app no longer calls them.
- Git history keeps the removed code. Bringing accounts back means a new decision, not a revert.
