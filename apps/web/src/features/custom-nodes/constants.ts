import { REPOSITORY_URL } from "#/features/app-shell/constants";

/** The IndexedDB database that keeps custom node modules downloaded from the Hub. */
export const MODULE_CACHE_DATABASE = "hexlode-custom-nodes";
export const MODULE_CACHE_VERSION = 1;
export const MODULE_CACHE_STORE = "modules";

/** A module download that takes longer than this is abandoned. */
export const MODULE_DOWNLOAD_TIMEOUT_MS = 30_000;

/** Where the API serves a module by its SHA-256. */
export const moduleDownloadPath = (sha256: string) => `/v1/hub/nodes/${sha256}/module`;

/**
 * Checked modules kept in memory between runs, so a run after an edit does not read and check
 * them again. Each is at most 4 MB; the oldest goes first.
 */
export const MAX_LOADED_MODULES = 32;

/** Hub custom nodes the Studio's library shows per search. */
export const LIBRARY_HUB_NODES = 20;

/** How long the Hub's list of custom nodes stays fresh in the library. */
export const HUB_NODES_STALE_MS = 60_000;

/**
 * The Hub lists everyone's custom nodes, newest first. The account page reads at most this many
 * pages of the largest size to find the ones the signed-in person published.
 */
export const OWN_NODES_MAX_PAGES = 10;

/** An upload can take a while on a slow connection: a module is up to 4 MB. */
export const UPLOAD_TIMEOUT_MS = 60_000;

/** What a custom node file is called on disk. */
export const MODULE_FILE_ACCEPT = ".wasm,application/wasm";

/** How to write a custom node. */
export const NODE_SDK_README_URL = `${REPOSITORY_URL}/blob/main/crates/hexlode-node-sdk/README.md`;

/** Characters of a module's SHA-256 shown to people. */
export const SHORT_HASH_LENGTH = 12;
