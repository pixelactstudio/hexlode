/**
 * Loads the support table, every case and its pipeline file, and the fixtures, through Vite's glob
 * imports so the browser gets them with the test bundle.
 */
import { importPipelineFile, type NamedPipeline } from "@hexlode/format";

import { type Case, caseSchema, type Support, supportSchema } from "#/validators";

import supportJson from "../support.json";

const CASE_FILES = import.meta.glob<unknown>("../cases/*/case.json", { eager: true, import: "default" });
const PIPELINE_FILES = import.meta.glob<string>("../cases/*/pipeline.json", {
  eager: true,
  query: "?raw",
  import: "default",
});
const FIXTURE_URLS = import.meta.glob<string>("../fixtures/*", { eager: true, query: "?url", import: "default" });

export interface LoadedCase {
  /** The case's folder name. */
  name: string;
  case: Case;
  pipeline: NamedPipeline;
}

export function readSupport(): Support {
  return supportSchema.parse(supportJson);
}

/** Every case, sorted by folder name. Throws, naming the case, when a file is not valid. */
export function readCases(): LoadedCase[] {
  return Object.entries(CASE_FILES)
    .map(([path, json]) => {
      const name = path.split("/").at(-2) ?? path;
      const parsed = caseSchema.safeParse(json);
      if (!parsed.success) throw new Error(`${name}: case.json is not valid: ${parsed.error.message}`);
      const pipelinePath = `../cases/${name}/${parsed.data.pipeline}`;
      const text = PIPELINE_FILES[pipelinePath];
      if (text === undefined) throw new Error(`${name}: ${parsed.data.pipeline} is missing`);
      let pipeline: NamedPipeline;
      try {
        pipeline = importPipelineFile(text);
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : String(reason);
        throw new Error(`${name}: the pipeline does not import: ${message}`, { cause: reason });
      }
      return { name, case: parsed.data, pipeline };
    })
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

/** The bytes of a file in `fixtures/`. */
export async function fixtureBytes(fixture: string) {
  const url = FIXTURE_URLS[`../fixtures/${fixture}`];
  if (url === undefined) throw new Error(`There is no fixture ${fixture}.`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Fixture ${fixture} could not be loaded: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}
