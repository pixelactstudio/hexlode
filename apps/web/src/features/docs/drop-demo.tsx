import { Button } from "@astryxdesign/core/Button";
import { motion } from "motion/react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { exportPipelineFile } from "@hexlode/format";
import type { DropFileSummary, HexlodeDropElement } from "@hexlode/sdk";

import { BeforeAfter } from "#/features/docs/before-after";
import { examplePipeline } from "#/features/docs/examples";
import { Flow, FlowGroup, FlowStep } from "#/features/docs/flow";
import { formatBytes, formatChange } from "#/lib/format";

/** The pipeline makes photos at most this many pixels long. */
const LONGEST_EDGE = 1600;
/** A photo with a location inside, for visitors with none at hand. */
const SAMPLE = "/examples/sample.jpg";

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

/** A file's address for an `<img>`, let go when another file takes its place. */
function useObjectUrl(file: File | undefined) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!file) return undefined;
    let isCurrent = true;
    const made = URL.createObjectURL(file);
    void Promise.resolve().then(() => {
      if (isCurrent) setUrl(made);
    });
    return () => {
      isCurrent = false;
      URL.revokeObjectURL(made);
    };
  }, [file]);
  return url;
}

/** What became of one photo: the same picture before and after. Left out when it cannot be shown. */
function Comparison({ file, result }: { file: File; result: DropFileSummary }) {
  const before = useObjectUrl(result.source?.file);
  const after = useObjectUrl(file);
  const [unreadable, setUnreadable] = useState<string>();
  if (!before || !after || !result.source || unreadable === before) return null;
  return (
    <>
      {/* A browser may not show the original, such as a HEIC photo. */}
      <img src={before} alt="" hidden onError={() => setUnreadable(before)} />
      <BeforeAfter
        alt={result.name}
        before={{ src: before, label: `Before, ${formatBytes(result.source.size)}` }}
        after={{ src: after, label: `After, ${formatBytes(result.size)}` }}
        ratio={`${result.width ?? 3} / ${result.height ?? 2}`}
      />
    </>
  );
}

type Run =
  | { state: "waiting" }
  | { state: "running"; count: number }
  | { state: "done"; files: File[]; summary: DropFileSummary[] };

/** What each step does, in the words of the last result once there is one. */
function stepTexts(run: Run): {
  arrives: ReactNode;
  resize: string;
  strip: string;
  convert: string;
  leaves: ReactNode;
} {
  const first = run.state === "done" ? run.summary[0] : undefined;
  if (!first?.source || !first.width || !first.height) {
    return {
      arrives: run.state === "running" ? `${run.count} chosen` : "Any size, even HEIC",
      resize: `At most ${LONGEST_EDGE} pixels`,
      strip: "Location and camera data go",
      convert: "WebP, quality 82",
      leaves: "Only the small file",
    };
  }
  const size = `${first.width} × ${first.height}`;
  return {
    arrives: `${first.source.name}, ${formatBytes(first.source.size)}`,
    resize: Math.max(first.width, first.height) === LONGEST_EDGE ? `Now ${size}` : `Fits already, ${size}`,
    strip: "No location or camera data left",
    convert: "WebP, quality 82",
    leaves: `${formatBytes(first.size)}, ${formatChange(first.source.size, first.size)}`,
  };
}

/** The real element, a drawing of what it does, and the photo before and after. */
export function DropDemo() {
  const host = useRef<HTMLDivElement>(null);
  const element = useRef<HexlodeDropElement>(undefined);
  const [run, setRun] = useState<Run>({ state: "waiting" });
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
      drop.pipeline = exportPipelineFile(examplePipeline("web-photos"));
      drop.addEventListener("hexlode-drop:processing", ({ detail }) => setRun({ state: "running", ...detail }));
      drop.addEventListener("hexlode-drop:processed", ({ detail }) => setRun({ state: "done", ...detail }));
      drop.addEventListener("hexlode-drop:error", () => setRun({ state: "waiting" }));
      element.current = drop;
      host.current?.append(drop);
    });
    return () => {
      isGone = true;
      drop?.remove();
    };
  }, []);
  const trySample = async () => {
    const response = await fetch(SAMPLE);
    if (!response.ok) return;
    // The element shows its own error.
    await element.current
      ?.process([new File([await response.blob()], "mountains.jpg", { type: "image/jpeg" })])
      .catch(() => undefined);
  };
  const texts = stepTexts(run);
  const [file] = run.state === "done" ? run.files : [];
  const [result] = run.state === "done" ? run.summary : [];
  return (
    <div className="not-prose my-6 flex flex-col">
      <div ref={host} className="min-h-32" />
      <div className="mt-3 flex flex-wrap items-center justify-center gap-3">
        <span className="text-secondary text-sm">No photo at hand?</span>
        <Button label="Try a sample photo" size="sm" variant="secondary" clickAction={trySample} />
      </div>
      <motion.div
        animate={run.state === "running" ? { opacity: [1, 0.5, 1] } : { opacity: 1 }}
        transition={run.state === "running" ? { duration: 1.2, repeat: Infinity } : { duration: 0.2 }}
      >
        <Flow label="What happens to each photo. Nothing is uploaded on this page.">
          <FlowStep icon="images" tone="blue" title="Your photo">
            {texts.arrives}
          </FlowStep>
          <FlowGroup title="In this browser" span={3}>
            <FlowStep icon="resize" tone="purple" title="Resize">
              {texts.resize}
            </FlowStep>
            <FlowStep icon="strip" tone="teal" title="Strip metadata">
              {texts.strip}
            </FlowStep>
            <FlowStep icon="convert" tone="green" title="Convert">
              {texts.convert}
            </FlowStep>
          </FlowGroup>
          <FlowStep icon="form" tone="orange" title="Your form">
            {texts.leaves}
          </FlowStep>
        </Flow>
      </motion.div>
      {file && result ? <Comparison file={file} result={result} /> : null}
    </div>
  );
}
