import type { HubPipelineVisibility } from "@hexlode/api-contract/hub/hub-pipelines.validators";

import {
  SLUG_SUFFIX_ALPHABET,
  SLUG_SUFFIX_LENGTH,
  SLUG_TITLE_MAX_LENGTH,
  UNLISTED_SLUG_SUFFIX_LENGTH,
} from "../../constants";

const FALLBACK_SLUG_TITLE = "pipeline";

/** The title in lower-case ASCII words joined by hyphens, or `pipeline` when nothing is left. */
export function slugifyTitle(title: string): string {
  const words = title
    .normalize("NFKD")
    .replaceAll(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "");
  const trimmed = words.slice(0, SLUG_TITLE_MAX_LENGTH).replaceAll(/-+$/g, "");
  return trimmed || FALLBACK_SLUG_TITLE;
}

/** A random suffix from an alphabet of 32 characters, so each byte maps without bias. */
export function randomSlugSuffix(
  random: (length: number) => Uint8Array = randomBytes,
  length: number = SLUG_SUFFIX_LENGTH,
): string {
  return Array.from(
    random(length),
    (byte) => SLUG_SUFFIX_ALPHABET[byte % SLUG_SUFFIX_ALPHABET.length],
  ).join("");
}

function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

/**
 * The title's slug and a random suffix. An unlisted pipeline is hidden only by its link, so its
 * suffix is long enough that links cannot be guessed; a public one keeps a short, readable suffix.
 */
export function createSlug(
  title: string,
  visibility: HubPipelineVisibility,
  random?: (length: number) => Uint8Array,
): string {
  const length = visibility === "unlisted" ? UNLISTED_SLUG_SUFFIX_LENGTH : SLUG_SUFFIX_LENGTH;
  return `${slugifyTitle(title)}-${randomSlugSuffix(random, length)}`;
}
