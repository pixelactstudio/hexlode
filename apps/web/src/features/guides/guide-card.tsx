import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import type { Pipeline } from "@hexlode/format";
import { ArrowRight } from "lucide-react";

import type { Guide } from "#/features/guides/types";
import { PipelineGraph } from "#/features/studio/pipeline-graph";

/** The guide's steps as a pipeline, to draw them. */
function pipelineOf(steps: string[]): Pipeline {
  return {
    nodes: steps.map((type) => ({ id: type, type, settings: {}, position: { x: 0, y: 0 } })),
    connections: steps
      .slice(1)
      .map((target, index) => ({ id: target, source: steps[index] ?? "", sourcePort: "out", target })),
  };
}

/** A guide's picture with the pipeline it builds in the corner. */
export function GuideCover({
  guide,
  isEager = false,
  className = "",
}: {
  guide: Guide;
  isEager?: boolean;
  className?: string;
}) {
  return (
    <div className={`relative aspect-video w-full shrink-0 overflow-hidden ${className}`}>
      <img
        src={`/examples/${guide.cover}.webp`}
        alt={guide.coverAlt}
        loading={isEager ? "eager" : "lazy"}
        className="absolute inset-0 size-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.02] motion-reduce:transform-none"
      />
      <div className="border-border bg-surface absolute bottom-3 left-3 rounded-md border p-1.5">
        <PipelineGraph pipeline={pipelineOf(guide.steps)} />
      </div>
    </div>
  );
}

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** "Privacy · 27 December 2026 · 4 min read". */
export function GuideFacts({ guide: { topic, date, minutes } }: { guide: Guide }) {
  return (
    <span className="text-secondary flex flex-wrap items-center gap-x-2 text-sm">
      <span className="text-primary font-medium">{topic}</span>
      <span aria-hidden="true">·</span>
      <time dateTime={date}>{day.format(new Date(date))}</time>
      <span aria-hidden="true">·</span>
      <span>{minutes} min read</span>
    </span>
  );
}

/** A guide in the list, on the same card as a tool. The large one has its picture beside the text. */
export function GuideCard({ guide, isLarge = false }: { guide: Guide; isLarge?: boolean }) {
  return (
    <ClickableCard
      label={guide.title}
      href={`/guides/${guide.slug}`}
      padding={0}
      height="100%"
      className="group overflow-hidden"
    >
      <div className={`flex h-full flex-col ${isLarge ? "lg:grid lg:grid-cols-[7fr_5fr]" : ""}`}>
        <GuideCover guide={guide} isEager={isLarge} />
        <div className={`flex flex-1 flex-col gap-2 p-5 ${isLarge ? "lg:justify-center lg:gap-4 lg:p-12" : ""}`}>
          <span className="text-secondary text-sm font-medium">{guide.topic}</span>
          <h2
            className={`text-primary m-0 font-semibold tracking-tight text-balance ${isLarge ? "text-2xl lg:text-4xl" : "text-xl"}`}
          >
            {guide.title}
          </h2>
          <p className={`text-secondary m-0 leading-relaxed text-pretty ${isLarge ? "text-lg" : "text-base"}`}>
            {guide.description}
          </p>
          <span
            className={`text-secondary group-hover:text-primary flex items-center justify-between pt-3 text-sm transition-colors ${isLarge ? "" : "mt-auto"}`}
          >
            {guide.minutes} min read
            <ArrowRight
              aria-hidden="true"
              className="size-4 transition-transform duration-200 ease-out group-hover:translate-x-1 motion-reduce:transform-none"
            />
          </span>
        </div>
      </div>
    </ClickableCard>
  );
}
