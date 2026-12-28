import type { ReactNode } from "react";

import { PAGE_FRAME } from "#/features/app-shell/constants";

/** What a page's content stands in, lined up with the top bar and footer. */
export function PageColumn({ children }: { children: ReactNode }) {
  return <div className={`${PAGE_FRAME} flex flex-col gap-10 px-4 py-10 sm:px-6`}>{children}</div>;
}
