import type { NamedPipeline } from "@hexlode/format";

/**
 * Why a pipeline did not fit in a link, and what to do. A watermark logo travels inside the
 * pipeline and is what makes one that big.
 */
export function linkTooLongMessage({ pipeline }: NamedPipeline) {
  const why = pipeline.nodes.some((node) => node.settings.logo)
    ? "The logo makes this pipeline too big for a link."
    : "This pipeline is too big for a link.";
  return `${why} Send the .hexlode file instead.`;
}
