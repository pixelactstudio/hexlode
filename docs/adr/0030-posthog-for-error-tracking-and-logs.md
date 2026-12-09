# PostHog for error tracking and logs

PostHog is the only service Hexlode reports to: analytics, error tracking and logs, from the
browser, the web server and the API. Sentry, which reported errors, logs and traces before, is gone.
One vendor means one project, one key, one set of privacy settings and one place to look, and the
deployment needs fewer secrets: the browser and the web server share the public PostHog key the
page already carries (ADR 0008), and the API takes its own key and host.

The privacy rules stay those of ADR 0005. In the browser, posthog-js stays cookieless, without
person profiles or session replay, and its exception autocapture and console capture lose file
names, paths and URL fragments before anything is sent; only console warnings and errors become
logs. The servers send exceptions through posthog-node under one fixed id per service, without a
person profile or GeoIP, and never send IP addresses, cookies, headers, request bodies or user
identities. The API withholds exception messages, as its logs already leave them out.

PostHog ingests logs as OpenTelemetry (OTLP). Instead of the OpenTelemetry SDK, the
`@hexlode/server-reports` package holds a small OTLP/HTTP JSON sender that both servers use, with a
capped queue, a batch size limit and a request timeout. It drops records rather than grow, never
throws into the caller, and flushes on shutdown.

## Considered options

- **Keep Sentry for errors and logs, PostHog for analytics.** Sentry's TanStack Start SDK traced
  requests and its tunnel got past content blockers, but it meant a second vendor with its own DSN,
  auth token, organisation and project, a runtime install in the image, and a second place to
  repeat every privacy rule.
- **The OpenTelemetry SDK for logs.** PostHog's Node guide uses it, but it brings several packages
  for what is one JSON POST, and its batching would still need the same bounds.

## Consequences

- No performance tracing. PostHog's web vitals stay as the browser's performance signal.
- A content blocker that stops posthog-js also stops browser error reports and logs. The app works
  the same without them.
- Readable browser stack traces need the web image build to upload source maps with the PostHog
  CLI, which is optional; the image never serves a map.
