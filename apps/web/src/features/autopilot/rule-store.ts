/**
 * Autopilot's rules and the files each has seen, in IndexedDB: folder handles can only be kept
 * there. Records that do not parse are left out rather than trusted.
 */
import { AUTOPILOT_DB, AUTOPILOT_DB_VERSION, MAX_RULES, RULES_STORE, SEEN_STORE } from "#/features/autopilot/constants";
import type { AutopilotRule, SeenFile } from "#/features/autopilot/types";
import { ruleSchema, seenRecordSchema } from "#/features/autopilot/validators";

export interface RuleStore {
  list: () => Promise<AutopilotRule[]>;
  put: (rule: AutopilotRule) => Promise<void>;
  /** Removes a rule and the files it saw. */
  remove: (id: string) => Promise<void>;
  seen: (ruleId: string) => Promise<Map<string, SeenFile>>;
  saveSeen: (ruleId: string, seen: ReadonlyMap<string, SeenFile>) => Promise<void>;
}

function settle<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () => reject(request.error ?? new Error("IndexedDB refused the request.")));
  });
}

function done(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.addEventListener("complete", () => resolve());
    transaction.addEventListener("error", () =>
      reject(transaction.error ?? new Error("IndexedDB refused the change.")),
    );
    transaction.addEventListener("abort", () =>
      reject(transaction.error ?? new Error("IndexedDB dropped the change.")),
    );
  });
}

function open(factory: IDBFactory) {
  const request = factory.open(AUTOPILOT_DB, AUTOPILOT_DB_VERSION);
  request.addEventListener("upgradeneeded", () => {
    const db = request.result;
    if (!db.objectStoreNames.contains(RULES_STORE)) db.createObjectStore(RULES_STORE, { keyPath: "id" });
    if (!db.objectStoreNames.contains(SEEN_STORE)) db.createObjectStore(SEEN_STORE, { keyPath: "ruleId" });
  });
  return settle(request);
}

/** The rule store of this browser. */
export async function openRuleStore(factory: IDBFactory = indexedDB): Promise<RuleStore> {
  const db = await open(factory);
  // A newer version of the app, or a reset, waits for no tab: this one lets go of the database.
  db.addEventListener("versionchange", () => db.close());
  return {
    async list() {
      const records: unknown[] = await settle(db.transaction(RULES_STORE).objectStore(RULES_STORE).getAll());
      return records
        .flatMap((record) => {
          const parsed = ruleSchema.safeParse(record);
          return parsed.success ? [parsed.data] : [];
        })
        .toSorted((a, b) => a.createdAt - b.createdAt)
        .slice(0, MAX_RULES);
    },
    async put(rule) {
      const transaction = db.transaction(RULES_STORE, "readwrite");
      transaction.objectStore(RULES_STORE).put(rule);
      await done(transaction);
    },
    async remove(id) {
      const transaction = db.transaction([RULES_STORE, SEEN_STORE], "readwrite");
      transaction.objectStore(RULES_STORE).delete(id);
      transaction.objectStore(SEEN_STORE).delete(id);
      await done(transaction);
    },
    async seen(ruleId) {
      const record: unknown = await settle(db.transaction(SEEN_STORE).objectStore(SEEN_STORE).get(ruleId));
      const parsed = seenRecordSchema.safeParse(record);
      return new Map(parsed.success ? parsed.data.files.map((file) => [file.name, file]) : []);
    },
    async saveSeen(ruleId, seen) {
      const transaction = db.transaction(SEEN_STORE, "readwrite");
      transaction.objectStore(SEEN_STORE).put({ ruleId, files: [...seen.values()] });
      await done(transaction);
    },
  };
}
