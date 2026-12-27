import { useEffect, useRef, useState } from "react";

import { exportPipelineFile } from "@hexlode/format";
import type { HexlodeDropElement } from "@hexlode/sdk";

import { examplePipeline } from "#/features/docs/examples";
import { formatBytes } from "#/lib/format";

interface Result {
  name: string;
  before: number;
  after: number;
}

const PIPELINE = "web-photos";

/** The element follows the system's colour scheme by itself. Here it takes the site's colours. */
const COLOURS = {
  background: "--color-background-card",
  foreground: "--color-text-primary",
  muted: "--color-text-secondary",
  border: "--color-border-emphasized",
  accent: "--color-accent",
  "accent-foreground": "--color-on-accent",
  "active-background": "--color-background-muted",
  error: "--color-error",
  focus: "--color-accent",
  font: "--font-family-body",
};

/** The real element on the page, with what a form would upload under it. */
export function DropDemo() {
  const host = useRef<HTMLDivElement>(null);
  const [results, setResults] = useState<Result[]>([]);
  useEffect(() => {
    let drop: HexlodeDropElement | undefined;
    let isGone = false;
    void import("@hexlode/sdk").then(() => {
      if (isGone) return;
      drop = document.createElement("hexlode-drop");
      drop.multiple = true;
      for (const [name, token] of Object.entries(COLOURS)) {
        drop.style.setProperty(`--hexlode-drop-${name}`, `var(${token})`);
      }
      drop.pipeline = exportPipelineFile(examplePipeline(PIPELINE));
      drop.addEventListener("hexlode-drop:processed", ({ detail }) => {
        setResults(
          detail.summary.map(({ name, size, source }) => ({ name, before: source?.size ?? size, after: size })),
        );
      });
      host.current?.append(drop);
    });
    return () => {
      isGone = true;
      drop?.remove();
    };
  }, []);
  return (
    <div className="not-prose my-6 flex flex-col gap-3">
      <div ref={host} className="min-h-32" />
      {results.length > 0 ? (
        <ul
          className="text-secondary m-0 flex list-none flex-col gap-1 p-0 text-sm"
          aria-label="What a form would upload"
        >
          {results.map(({ name, before, after }) => (
            <li key={name}>
              <span className="text-primary font-medium">{name}</span>: {formatBytes(before)} before,{" "}
              {formatBytes(after)} to upload
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
