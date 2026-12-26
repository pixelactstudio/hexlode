# PostHog for error tracking and logs

PostHog is the only service Hexlode reports to: analytics, error tracking and logs, from the
browser. Sentry, which reported errors, logs and traces before, is gone. One vendor means one
project, one key, one set of privacy settings and one place to look.

The web server that also reported its errors and logs, through `@hexlode/server-reports`, went with
the server itself (ADR 0032).

The privacy rules stay those of ADR 0005. posthog-js stays cookieless, without person profiles or
session replay, and its exception autocapture and console capture lose file names, paths and URL
fragments before anything is sent; only console warnings and errors become logs.

The app also reports what it catches, which autocapture never sees: render errors the router's
boundaries catch, workers that crash, and caught errors that point at a bug or a broken browser,
such as a `TypeError`, a WebAssembly trap or a full disk. The engine marks those (`fault`), so an
expected failure, such as a damaged image, stays a count. Each report names its source, surface and
node type, and each is sent once per tab, at most 20 of them.

## Considered options

- **Keep Sentry for errors and logs, PostHog for analytics.** Sentry's TanStack Start SDK traced
  requests and its tunnel got past content blockers, but it meant a second vendor with its own DSN,
  auth token, organisation and project, and a second place to repeat every privacy rule.
- **Reporting every failed item.** Damaged and unsupported files would drown the bugs.

## Consequences

- No performance tracing. PostHog's web vitals stay as the browser's performance signal.
- A content blocker that stops posthog-js also stops browser error reports and logs. The app works
  the same without them.
- Readable stack traces need the build to upload source maps with the PostHog CLI, which is
  optional; no deployment serves a map.
