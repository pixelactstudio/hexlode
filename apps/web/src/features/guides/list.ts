import type { Guide } from "#/features/guides/types";

declare const HEXLODE_GUIDES_INDEX: Guide[];

/** Every guide, in the list's order. The build writes it in (see `vite.config.ts`). */
export const GUIDES = HEXLODE_GUIDES_INDEX;

export function guideOf(slug: string) {
  return GUIDES.find((guide) => guide.slug === slug);
}
