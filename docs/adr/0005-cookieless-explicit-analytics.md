# Cookieless analytics with masked autocapture

PostHog starts as its TanStack Start guide shows (`defaults`, `api_host`), with
`cookieless_mode: 'always'` and `person_profiles: 'never'`, so it stores nothing in the browser and
the app needs no consent banner. PostHog hashes each visitor's IP address, user agent and host into
an anonymous ID that changes daily, and the project discards the IP afterwards. The client leaves
`$ip` alone: PostHog drops cookieless events that arrive without one.

PostHog captures pageviews, page leaves, clicks, rage and dead clicks, heatmaps and web vitals by
itself, which fills the web analytics dashboard. File names are shown on screen, so autocapture
masks every element's text and attributes (`mask_all_text`, `mask_all_element_attributes`), and
session replay stays off. PostHog also tracks errors and collects logs (ADR 0030): exceptions and
console warnings and errors lose file names and paths before they are sent. Every URL that PostHog
sends loses the part after its `#`, because a pipeline link carries the whole pipeline there
(ADR 0013).

The app also sends its own named events from one analytics module, each checked against a schema.
They carry the product signal autocapture cannot: tools, pipeline shapes, node types, settings,
counts, timings and error codes. Events never contain file names, paths, pixels, image metadata or
text the user types.

Every event carries the app version and an `environment` property, `production` or
`development`, from `HEXLODE_ENVIRONMENT`. Local runs with a key report to the same project, since
the free plan has one, and PostHog's test account filter keeps them out of dashboards.

## Considered options

- **Explicit events only** (the first version). Private, but the web analytics dashboard stayed
  empty and nothing showed where people clicked or got stuck.
- **Autocapture with text.** Buttons would be named in PostHog, but clicks on file lists would
  send file names.
