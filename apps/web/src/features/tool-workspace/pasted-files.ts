import type { LocalInputFile } from "#/features/image-input/folder";

/**
 * Files from the clipboard with names of their own. Browsers call every pasted picture
 * `image.png`, and a list tells its images apart by name.
 */
export function namePasted(files: readonly File[], taken: Iterable<string>): LocalInputFile[] {
  const names = new Set(taken);
  return files.map((file) => {
    const dot = file.name.lastIndexOf(".");
    const stem = dot > 0 ? file.name.slice(0, dot) : file.name;
    const extension = dot > 0 ? file.name.slice(dot) : "";
    let relativePath = file.name;
    for (let count = 2; names.has(relativePath); count += 1) relativePath = `${stem}-${count}${extension}`;
    names.add(relativePath);
    return { file, relativePath };
  });
}
