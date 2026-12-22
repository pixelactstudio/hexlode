import { HexlodeError } from "#/errors";
import type { WrittenFile } from "#/validators";

/** The files a pipeline wrote, as File objects. A run that wrote none is an error. */
export function outputFiles(written: WrittenFile[]) {
  if (written.length === 0) throw new HexlodeError("no_output", "The pipeline wrote no files for these images.");
  const lastModified = Date.now();
  return written.map((file) => new File([file.bytes], file.name, { type: file.type, lastModified }));
}
