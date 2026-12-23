import type { CropSettings } from "@hexlode/format";
import { planCrop } from "@hexlode/core/nodes";

/** The whole original with the part the crop cuts away dimmed and a frame around what it keeps. */
export function CropStage({
  url,
  name,
  settings,
  size,
}: {
  url: string;
  name: string;
  settings: CropSettings;
  /** The image's size as it is shown, turned upright. */
  size: { width: number; height: number };
}) {
  const { width, height } = size;
  const kept = planCrop(settings, width, height);
  const frame = `M${kept.x} ${kept.y}v${kept.height}h${kept.width}v${-kept.height}Z`;
  return (
    <div className="bg-muted min-h-0 flex-1 p-4 sm:p-6">
      {/* The picture and the drawing fill the same box and fit the same shape, so they line up. */}
      <div className="relative h-full w-full">
        <img src={url} alt={name} draggable={false} className="absolute inset-0 h-full w-full object-contain" />
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="absolute inset-0 h-full w-full"
          role="img"
          aria-label={`The crop keeps ${kept.width} × ${kept.height} pixels`}
          fill="none"
        >
          <path d={`M0 0H${width}V${height}H0Z ${frame}`} fillRule="evenodd" className="fill-overlay" opacity="0.8" />
          <path d={frame} vectorEffect="non-scaling-stroke" strokeWidth="4" className="stroke-overlay" />
          <path d={frame} vectorEffect="non-scaling-stroke" strokeWidth="2" className="stroke-on-dark" />
        </svg>
      </div>
    </div>
  );
}
