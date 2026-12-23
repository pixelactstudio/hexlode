/** The stage's caption: an image's format, dimensions and file size, before and after. */
import { FORMAT_LABELS, type ItemFormat } from "@hexlode/format";
import { formatBytes, formatChange } from "#/lib/format";

export interface FileFacts {
  format?: string;
  width?: number;
  height?: number;
  size?: number;
  approximate?: boolean;
}

export interface CaptionFact {
  id: "dimensions" | "size" | "format";
  text: string;
  /** The change in size, such as "−74%". */
  change?: string;
  tone?: "smaller" | "larger";
}

export function formatLabel(format: string | undefined) {
  return format ? (FORMAT_LABELS[format as ItemFormat] ?? format) : undefined;
}

/** "4.2 MB → 1.1 MB", or one of the two when they are equal or the other is not known. */
function changed(before: string | undefined, after: string | undefined) {
  if (before && after && before !== after) return `${before} → ${after}`;
  return after ?? before;
}

const dimensionsOf = ({ width, height }: FileFacts) => (width && height ? `${width} × ${height}` : undefined);

/** The facts in reading order: what the tool changed leads, so new dimensions come before the size. */
export function captionFacts(before: FileFacts, after: FileFacts | null): CaptionFact[] {
  const facts: CaptionFact[] = [];
  const beforeSize = before.size === undefined ? undefined : formatBytes(before.size);
  const about = after?.approximate ? "about " : "";
  const afterSize = after?.size === undefined ? undefined : `${about}${formatBytes(after.size)}`;
  const size = changed(beforeSize, afterSize);
  if (size) {
    const measured = before.size !== undefined && after?.size !== undefined;
    facts.push({
      id: "size",
      text: size,
      ...(measured
        ? {
            change: formatChange(before.size as number, after.size as number),
            tone:
              (after.size as number) < (before.size as number)
                ? "smaller"
                : (after.size as number) > (before.size as number)
                  ? "larger"
                  : undefined,
          }
        : {}),
    });
  }
  const from = dimensionsOf(before);
  const to = after ? dimensionsOf(after) : undefined;
  const dimensions = changed(from, to);
  if (dimensions) {
    const fact = { id: "dimensions" as const, text: dimensions };
    if (from && to && from !== to) facts.unshift(fact);
    else facts.push(fact);
  }
  const format = changed(formatLabel(before.format), formatLabel(after?.format));
  if (format) facts.push({ id: "format", text: format });
  return facts;
}
