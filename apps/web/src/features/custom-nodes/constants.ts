/** The IndexedDB database that keeps custom node modules downloaded from the Hub. */
export const MODULE_CACHE_DATABASE = "hexlode-custom-nodes";
export const MODULE_CACHE_VERSION = 1;
export const MODULE_CACHE_STORE = "modules";

/** A module download that takes longer than this is abandoned. */
export const MODULE_DOWNLOAD_TIMEOUT_MS = 30_000;

/** Where the API serves a module by its SHA-256. */
export const moduleDownloadPath = (sha256: string) => `/v1/hub/nodes/${sha256}/module`;
