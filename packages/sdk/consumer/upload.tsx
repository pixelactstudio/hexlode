/** Never runs. Type checking it proves that the element's types reach JSX. */
// oxlint-disable-next-line unicorn/require-module-specifiers -- The import the docs ask for: it only brings types.
import type {} from "@hexlode/sdk/react";

import web from "./web.json";

export function Upload() {
  return (
    <form>
      <hexlode-drop name="photos" multiple max-files={5} pipeline={web} />
      {/* @ts-expect-error: `max-files` is a number or text. */}
      <hexlode-drop max-files={true} />
    </form>
  );
}
