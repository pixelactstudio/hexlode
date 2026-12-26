/** Rules one browser keeps. Each watches one folder, so a handful covers every real setup. */
export const MAX_RULES = 8;

/** How often a rule looks at its folder while the tab is open. */
export const POLL_INTERVAL_MS = 10_000;

/** Failed runs in a row that wrote nothing before a file is given up on. */
export const MAX_FAILED_RUNS = 3;

/** Files one look runs through the pipeline; the rest wait for the next look. */
export const MAX_FILES_PER_POLL = 25;

/** Larger files are left alone and reported, so one huge file never stalls a rule. */
export const MAX_FILE_BYTES = 200 * 1024 * 1024;

/** Entries of a folder one look reads. Files past this are not seen at all. */
export const MAX_LISTED_FILES = 5000;

/** Files a rule remembers by name, size and date; the oldest are forgotten first. */
export const MAX_SEEN_FILES = 5000;

/** Names tried when an output's name is taken: `photo.webp`, then `photo-1.webp` up to this. */
export const MAX_NAME_COUNTER = 9999;

/** The IndexedDB database that keeps the rules, their folder handles and the files they saw. */
export const AUTOPILOT_DB = "hexlode-autopilot";
export const AUTOPILOT_DB_VERSION = 1;
export const RULES_STORE = "rules";
export const SEEN_STORE = "seen";
