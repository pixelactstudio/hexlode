/** The guides, in the order `/guides` lists them. Each is at `/guides/<slug>`. */
export const GUIDE_SLUGS = [
  "compress-a-folder",
  "build-a-pipeline",
  "process-before-upload",
  "github-action",
  "command-line",
  "ai-agent",
] as const;

export type GuideSlug = (typeof GUIDE_SLUGS)[number];

export function isGuide(slug: string): slug is GuideSlug {
  return (GUIDE_SLUGS as readonly string[]).includes(slug);
}
