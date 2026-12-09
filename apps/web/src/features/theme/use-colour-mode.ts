import { useSyncExternalStore } from "react";

import { colourModeStore } from "#/features/theme/colour-mode";
import { DEFAULT_COLOUR_MODE } from "#/features/theme/constants";

/** The colour mode the user picked. Dark during server rendering, like the first paint. */
export function useColourMode() {
  const store = colourModeStore();
  return useSyncExternalStore(store.subscribe, store.get, () => DEFAULT_COLOUR_MODE);
}
