/** What the sidebar and the page titles need from the docs' files. */
export interface DocsIndex {
  pages: { file: string; title: string; description: string }[];
  /** Each folder's `meta.json`: its name and its pages in order. */
  folders: { file: string; meta: { title: string; pages: string[] } }[];
}
