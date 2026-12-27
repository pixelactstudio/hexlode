/**
 * Measured sizes as bars, each with its number, so the picture also reads as a list. One bar can
 * stand out; the rest stay grey.
 */
export function SizeBars({
  label,
  rows,
  highlight,
  unit = "KB",
}: {
  /** What was measured, for people who cannot see the bars and as the caption. */
  label: string;
  rows: [name: string, size: number][];
  highlight?: string;
  unit?: string;
}) {
  const largest = Math.max(...rows.map(([, size]) => size));
  return (
    <figure className="not-prose border-border bg-card my-6 rounded-lg border p-4" aria-label={label}>
      <dl className="m-0 grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-3 text-sm">
        {rows.map(([name, size]) => (
          <div key={name} className="contents">
            <dt className="text-primary font-medium">{name}</dt>
            <dd className="m-0 flex items-center gap-3">
              <span
                aria-hidden="true"
                className={`h-4 min-w-0.5 rounded-r-sm ${name === highlight ? "bg-green-vivid" : "bg-gray-vivid/40"}`}
                // The number beside the longest bar needs its own room.
                style={{ width: `calc((100% - 6rem) * ${size / largest})` }}
              />
              <span className="text-secondary whitespace-nowrap tabular-nums">
                {size.toLocaleString("en")} {unit}
              </span>
            </dd>
          </div>
        ))}
      </dl>
      <figcaption className="text-secondary mt-4 text-xs">{label}</figcaption>
    </figure>
  );
}
