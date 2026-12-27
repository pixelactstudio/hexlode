import { ChevronsLeftRight } from "lucide-react";
import { type CSSProperties, useState } from "react";

interface Side {
  src: string;
  /** What the side shows, such as "Original, 4.8 MB". */
  label: string;
}

const TAG = "bg-surface text-primary pointer-events-none absolute top-3 rounded-sm px-2 py-1 text-xs font-medium";

/** Two pictures of one size on top of each other, with a handle that uncovers one or the other. */
export function BeforeAfter({
  before,
  after,
  alt,
  ratio = "3 / 2",
}: {
  before: Side;
  after: Side;
  /** What is in the picture. */
  alt: string;
  ratio?: CSSProperties["aspectRatio"];
}) {
  const [split, setSplit] = useState(50);
  return (
    <div
      className="not-prose border-border has-focus-visible:outline-primary relative my-6 overflow-hidden rounded-lg border select-none has-focus-visible:outline-2"
      style={{ aspectRatio: ratio }}
    >
      <img src={after.src} alt={alt} loading="lazy" className="absolute inset-0 size-full object-cover" />
      <img
        src={before.src}
        alt=""
        loading="lazy"
        className="absolute inset-0 size-full object-cover"
        style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
      />
      <span className={`${TAG} left-3`}>{before.label}</span>
      <span className={`${TAG} right-3`}>{after.label}</span>
      <span
        aria-hidden="true"
        className="bg-surface pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2"
        style={{ left: `${split}%` }}
      >
        <span className="bg-surface text-primary absolute top-1/2 left-1/2 flex size-9 -translate-1/2 items-center justify-center rounded-full shadow-md">
          <ChevronsLeftRight className="size-4" />
        </span>
      </span>
      <input
        type="range"
        min={0}
        max={100}
        value={split}
        onChange={(event) => setSplit(Number(event.target.value))}
        aria-label={`Compare ${before.label} with ${after.label}`}
        className="absolute inset-0 m-0 size-full cursor-ew-resize touch-pan-y opacity-0"
      />
    </div>
  );
}
