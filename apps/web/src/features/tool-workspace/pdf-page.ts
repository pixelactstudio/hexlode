/**
 * Where an image sits on its page of a PDF, for the stage. It follows the layout of the engine's
 * Images to PDF node, which a test compares it with.
 */
import type { ImagesToPdfSettings } from "@hexlode/format";

const PAPER = {
  a4: { width: 595.28, height: 841.89 },
  letter: { width: 612, height: 792 },
};
const POINTS_PER_PIXEL = 0.75;
const POINTS_PER_MILLIMETRE = 72 / 25.4;

export interface PageLayout {
  /** The page's size in points. */
  width: number;
  height: number;
  /** The image on it, in points from the top-left corner. */
  box: { x: number; y: number; width: number; height: number };
}

/** The page for an upright image. */
export function pageLayout(settings: ImagesToPdfSettings, image: { width: number; height: number }): PageLayout {
  const margin = settings.margin * POINTS_PER_MILLIMETRE;
  if (settings.pageSize === "image") {
    const width = image.width * POINTS_PER_PIXEL;
    const height = image.height * POINTS_PER_PIXEL;
    return { width: width + margin * 2, height: height + margin * 2, box: { x: margin, y: margin, width, height } };
  }
  const paper = PAPER[settings.pageSize];
  const landscape =
    settings.orientation === "landscape" || (settings.orientation === "auto" && image.width > image.height);
  const page = landscape ? { width: paper.height, height: paper.width } : paper;
  const scale = Math.min((page.width - margin * 2) / image.width, (page.height - margin * 2) / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  return { ...page, box: { x: (page.width - width) / 2, y: (page.height - height) / 2, width, height } };
}

const PAPER_NAMES = { a4: "A4", letter: "Letter" };

/** "A4, landscape", or the page's size in millimetres when it follows the image. */
export function describePage(settings: ImagesToPdfSettings, page: PageLayout) {
  if (settings.pageSize !== "image") {
    return `${PAPER_NAMES[settings.pageSize]}, ${page.width > page.height ? "landscape" : "portrait"}`;
  }
  const millimetres = (points: number) => Math.round(points / POINTS_PER_MILLIMETRE);
  return `${millimetres(page.width)} × ${millimetres(page.height)} mm`;
}
