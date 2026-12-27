import { NODE_CATALOGUE, type Pipeline } from "@hexlode/format";

import { IconTile } from "#/features/app-shell/icon-tile";
import { type GraphCell, graphCells } from "#/features/studio/graph-cells";
import { iconOf, toneOf } from "#/features/studio/node-ui";

/** An icon tile and the room to the next one, in pixels. */
const TILE = 28;
const STEP = { x: 39, y: 40 };

const centre = ({ column, row }: GraphCell) => ({ x: column * STEP.x + TILE / 2, y: row * STEP.y + TILE / 2 });

/** A small drawing of a pipeline: each node's icon, joined as they are on the canvas. */
export function PipelineGraph({ pipeline }: { pipeline: Pipeline }) {
  const cells = graphCells(pipeline);
  const byId = new Map(cells.map((cell) => [cell.id, cell]));
  const width = Math.max(...cells.map(({ column }) => column)) * STEP.x + TILE;
  const height = Math.max(...cells.map(({ row }) => row)) * STEP.y + TILE;
  return (
    <div aria-hidden="true" className="relative shrink-0" style={{ width, height }}>
      <svg className="text-border-strong absolute inset-0" width={width} height={height} fill="none">
        {pipeline.connections.map(({ id, source, target }) => {
          const [from, to] = [byId.get(source), byId.get(target)];
          if (!from || !to) return null;
          const [a, b] = [centre(from), centre(to)];
          const middle = (a.x + b.x) / 2;
          return (
            <path
              key={id}
              d={`M${a.x} ${a.y}C${middle} ${a.y} ${middle} ${b.y} ${b.x} ${b.y}`}
              stroke="currentColor"
              strokeWidth={1.5}
            />
          );
        })}
      </svg>
      {cells.map(({ id, type, column, row }) => {
        const icon = iconOf(type);
        return icon ? (
          // The surface behind the tint hides the line that runs to the tile's centre.
          <span
            key={id}
            className="bg-surface absolute flex rounded-sm"
            style={{ left: column * STEP.x, top: row * STEP.y }}
          >
            <IconTile icon={icon} tone={toneOf(NODE_CATALOGUE.get(type)?.category)} size="sm" />
          </span>
        ) : null;
      })}
    </div>
  );
}
