import type { Pipeline } from "@hexlode/format";

import type { Guide } from "#/features/guides/types";
import { PipelineGraph } from "#/features/studio/pipeline-graph";
import { RouterLink } from "#/lib/router-link";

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
export function GuideCover({ guide, isEager = false }: { guide: Guide; isEager?: boolean }) {
  return (
    <div className="border-border relative aspect-video w-full overflow-hidden rounded-lg border">
      <img
        src={`/examples/${guide.cover}.webp`}
        alt={guide.coverAlt}
        loading={isEager ? "eager" : "lazy"}
        className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none"
      />
      <div className="bg-surface absolute bottom-3 left-3 rounded-md p-1.5">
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

/** A guide in the list. The large one has its picture beside the text. */
export function GuideCard({ guide, isLarge = false }: { guide: Guide; isLarge?: boolean }) {
  return (
    <RouterLink
      href={`/guides/${guide.slug}`}
      className={`group text-primary flex flex-col gap-4 no-underline ${isLarge ? "lg:grid lg:grid-cols-[3fr_2fr] lg:items-center lg:gap-10" : ""}`}
    >
      <GuideCover guide={guide} isEager={isLarge} />
      <div className="flex flex-col gap-2">
        <GuideFacts guide={guide} />
        <h2
          className={`m-0 font-semibold tracking-tight text-balance group-hover:underline ${isLarge ? "text-3xl" : "text-xl"}`}
        >
          {guide.title}
        </h2>
        <p className={`text-secondary m-0 leading-relaxed ${isLarge ? "text-lg" : "text-base"}`}>
          {guide.description}
        </p>
      </div>
    </RouterLink>
  );
}
