import type { ReactNode } from "react";

/** Pictures side by side, two in a row on a phone. */
export function Shots({ children }: { children: ReactNode }) {
  return (
    <div className="not-prose my-6 grid grid-cols-2 gap-3 md:auto-cols-fr md:grid-flow-col md:grid-cols-none md:*:max-w-md">
      {children}
    </div>
  );
}

/** One picture from `public/examples` with a line under it. Transparent parts show a checkerboard. */
export function Shot({ name, alt, children }: { name: string; alt: string; children?: ReactNode }) {
  return (
    <figure className="m-0 flex min-w-0 flex-col gap-2">
      <div className="border-border flex aspect-square items-center justify-center overflow-hidden rounded-md border bg-[repeating-conic-gradient(var(--color-background-muted)_0_25%,transparent_0_50%)] bg-size-[16px_16px]">
        <img src={`/examples/${name}.webp`} alt={alt} loading="lazy" className="max-h-full max-w-full" />
      </div>
      <figcaption className="text-secondary text-xs [&_p]:m-0 [&_p]:text-xs [&_p]:text-inherit">{children}</figcaption>
    </figure>
  );
}
