/** What the list of guides and a guide's heading show, read from the guide's file by the build. */
export interface Guide {
  /** Its file in `content` without the extension, and the end of its address. */
  slug: string;
  title: string;
  description: string;
  /** One word or two over the title, such as "Privacy". */
  topic: string;
  /** The day it came out, as `2026-12-27`. */
  date: string;
  /** Its picture in `public/examples`, without the extension, and what is in it. */
  cover: string;
  coverAlt: string;
  /** The node types drawn on the picture. */
  steps: string[];
  /** Minutes it takes to read. */
  minutes: number;
}
