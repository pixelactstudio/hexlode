/** A small rectangle in the shape of an aspect ratio, for the ratio buttons. */
export function AspectShape({ ratio }: { ratio: number }) {
  const width = ratio >= 1 ? 14 : Math.max(5, 14 * ratio);
  const height = ratio >= 1 ? Math.max(5, 14 / ratio) : 14;
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none">
      <rect
        x={(16 - width) / 2}
        y={(16 - height) / 2}
        width={width}
        height={height}
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}
