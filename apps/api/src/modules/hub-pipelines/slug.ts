import { SLUG_SUFFIX_ALPHABET, SLUG_SUFFIX_LENGTH, SLUG_TITLE_MAX_LENGTH } from "../../constants";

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
export function randomSlugSuffix(random: (length: number) => Uint8Array = randomBytes): string {
  return Array.from(
    random(SLUG_SUFFIX_LENGTH),
    (byte) => SLUG_SUFFIX_ALPHABET[byte % SLUG_SUFFIX_ALPHABET.length],
  ).join("");
}

function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function createSlug(title: string, random?: (length: number) => Uint8Array): string {
  return `${slugifyTitle(title)}-${randomSlugSuffix(random)}`;
}
