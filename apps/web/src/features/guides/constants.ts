import { REPOSITORY_URL } from "#/features/app-shell/constants";

/** Who took the photos, and how the pictures and figures were made. */
export const PICTURES_URL = `${REPOSITORY_URL}/blob/main/docs/example-pictures.md`;

/** Where the guides' files are in the repository, for "Edit on GitHub". */
export const GUIDES_SOURCE_PATH = "apps/web/src/features/guides/content";

/** Words a minute, to say how long a guide takes. Code and tables count as words. */
export const READING_SPEED = 220;

/** How many guides follow at the end of one. */
export const MORE_GUIDES = 3;
