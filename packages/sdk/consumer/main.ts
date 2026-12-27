import { checkPipeline, type HexlodeDropElement, runPipeline } from "@hexlode/sdk";

import web from "./web.json";

async function describe(file: File | undefined) {
  if (!file) throw new Error("Nothing was written.");
  const { width } = await createImageBitmap(file);
  return { name: file.name, type: file.type, width };
}

/** What the test calls: every way a site can use the package, on one photo. */
const site = {
  check: () => checkPipeline(web),
  run: async (photo: File) => describe((await runPipeline([photo], web))[0]),
  drop: async (photo: File) => {
    const drop: HexlodeDropElement | null = document.querySelector("hexlode-drop");
    return describe((await drop?.process([photo]))?.[0]);
  },
};

export type Site = typeof site;

Object.assign(window, { site });
