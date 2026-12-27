import { Button } from "@astryxdesign/core/Button";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { Fragment } from "react";

import { NODE_CATALOGUE } from "@hexlode/format";

import { IconTile } from "#/features/app-shell/icon-tile";
import { type ExampleId, examplePipeline } from "#/features/docs/examples";
import { openInStudio } from "#/features/pipeline-tools/open-in-studio";
import { summariseNode } from "#/features/studio/node-summary";
import { iconOf, toneOf } from "#/features/studio/node-ui";

/** A pipeline as a row of its nodes, with a button that opens it in the Studio. */
export function PipelineExample({ id }: { id: ExampleId }) {
  const navigate = useNavigate();
  const named = examplePipeline(id);
  return (
    <figure className="not-prose border-border bg-card my-6 flex flex-col gap-4 rounded-lg border p-4">
      <figcaption className="flex items-center justify-between gap-3">
        <span className="text-primary text-sm font-medium">{named.name}</span>
        <Button
          label="Open in the Studio"
          size="sm"
          variant="secondary"
          onClick={() => {
            openInStudio(named);
            void navigate({ to: "/studio", search: { pipeline: undefined } });
          }}
        />
      </figcaption>
      <ol className="m-0 flex list-none flex-wrap items-center gap-2 p-0">
        {named.pipeline.nodes.map(({ id: node, type, settings }, index) => {
          const entry = NODE_CATALOGUE.get(type);
          const icon = iconOf(type);
          const isEnd = type === "files" || type === "output";
          const summary = isEnd ? "" : summariseNode(type, settings);
          return (
            <Fragment key={node}>
              <li className="border-border bg-surface flex items-center gap-2.5 rounded-md border py-1.5 pr-3 pl-1.5">
                {icon ? <IconTile icon={icon} tone={toneOf(entry?.category)} size="sm" /> : null}
                <span className="flex flex-col text-xs leading-tight">
                  <span className="text-primary font-medium">{entry?.label}</span>
                  {summary ? <span className="text-secondary">{summary}</span> : null}
                </span>
              </li>
              {index < named.pipeline.nodes.length - 1 ? (
                <li aria-hidden="true" className="text-secondary">
                  <ArrowRight className="size-3.5" />
                </li>
              ) : null}
            </Fragment>
          );
        })}
      </ol>
    </figure>
  );
}
