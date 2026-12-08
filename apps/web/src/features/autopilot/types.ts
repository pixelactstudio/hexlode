/** A file as a rule remembers it: changed when its size or date changes. */
export interface SeenFile {
  name: string;
  size: number;
  lastModified: number;
}

/** A file in a watched folder, with the handle to read it. */
export interface ListedFile extends SeenFile {
  getFile: () => Promise<File>;
}

/** The parts of a folder handle Autopilot reads. Real handles and test folders both have them. */
export interface WatchedFolder {
  readonly name: string;
  values: () => AsyncIterable<
    | { readonly kind: "file"; readonly name: string; getFile: () => Promise<File> }
    | { readonly kind: "directory"; readonly name: string }
  >;
}

/** A rule: new or changed files in `source` run through a saved pipeline into `output`. */
export interface AutopilotRule {
  id: string;
  pipelineId: string;
  source: FileSystemDirectoryHandle;
  output: FileSystemDirectoryHandle;
  paused: boolean;
  createdAt: number;
}

/**
 * What a rule is doing: watching its folder, running, paused by the user, waiting for the user
 * to allow its folders again after a reload, or stopped by a problem it names.
 */
export type RuleStatus = "watching" | "running" | "paused" | "needs-permission" | "error";

/** A rule with what happened last. */
export interface RuleView extends AutopilotRule {
  status: RuleStatus;
  /** When the rule last ran its pipeline, or null. */
  lastRunAt: number | null;
  /** Files the last run took, outputs it wrote and items that failed. */
  lastFiles: number;
  lastWritten: number;
  lastFailed: number;
  /** What went wrong or was left out last, in words for the user. */
  message: string | null;
}

/** What running the pipeline on some files did. */
export interface PassResult {
  written: number;
  failed: number;
  /** Files the pipeline does not take. */
  refused: number;
  error?: string;
}
