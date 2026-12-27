/* oxlint-disable -- Its fixes remove the import below, which only brings types and is what the docs ask for. */
/** Never runs. Type checking it proves that the element's types reach JSX. */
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
