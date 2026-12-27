/** A line of an MDX file's frontmatter. Tests hold the docs and the guides to this form. */
export function frontmatterField(text: string, name: string) {
  return new RegExp(`^${name}: (.+)$`, "m").exec(text)?.[1] ?? "";
}
