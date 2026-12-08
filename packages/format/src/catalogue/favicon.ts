import { z } from "zod";

import { ICO_TYPES, JSON_TYPES, PNG_TYPES, TEXT_TYPES } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";
import { colour } from "#/catalogue/settings";
import { ALL_IMAGE_TYPES, union } from "#/item-types";

const schema = z.object({
  /** Non-square images fit inside the square, or fill it and lose their sides. */
  fit: z.enum(["contain", "cover"]).default("contain"),
  /** Space around the image in each icon, in percent of the icon size. */
  padding: z.number().min(0).max(30).default(0),
  /** Fills the Apple and maskable icons, which must be opaque. */
  background: colour("#ffffff"),
  themeColour: colour("#ffffff"),
  /** The app name in the web app manifest. The image's name when empty. */
  name: z.string().max(80).default(""),
  /** Put before each file name in the manifest and HTML, such as `/icons/`. */
  path: z.string().max(300).default("/"),
});

export type FaviconSettings = z.infer<typeof schema>;

export const faviconEntry = defineEntry({
  type: "favicon",
  label: "Favicon / App icons",
  category: "output",
  description: "Makes every favicon and app icon size from one image.",
  privateSettings: ["name", "path"],
  schema,
  ports: () => [{ id: "out", label: "Icons and files" }],
  accepts: () => ALL_IMAGE_TYPES,
  produces: () => union([ICO_TYPES, PNG_TYPES, JSON_TYPES, TEXT_TYPES]),
});
