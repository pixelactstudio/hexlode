/// <reference lib="webworker" />
/**
 * Draws previews of files the browser cannot show in an image element, such as HEIC, JPEG XL and
 * QOI, one at a time so a long list never holds more than one decoded image.
 */

import { codecLoadFailed, loadImageItem, scaleDown, uprightPixelsOf } from "@hexlode/core/images";
import { type ThumbnailRequest, type ThumbnailResponse, thumbnailRequestSchema } from "#/features/previews/protocol";
import { browserCodecs, displayBlob, fromOwnerPage } from "@hexlode/host-browser";

const scope = self as unknown as DedicatedWorkerGlobalScope;
// oxlint-disable-next-line unicorn/require-post-message-target-origin -- A worker posts to its page, which takes no target origin.
const post = (message: ThumbnailResponse) => scope.postMessage(message);
let queue = Promise.resolve();

async function draw({ id, file, name, edge }: ThumbnailRequest) {
  try {
    const item = await loadImageItem(new Uint8Array(await file.arrayBuffer()), name);
    const pixels = await scaleDown(await uprightPixelsOf(item, browserCodecs), edge, browserCodecs);
    post({ id, image: await displayBlob(pixels) });
  } catch (reason) {
    post({ id, error: reason instanceof Error ? reason.message : "The preview failed.", stale: codecLoadFailed() });
  }
}

scope.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (!fromOwnerPage(event, scope)) return;
  const parsed = thumbnailRequestSchema.safeParse(event.data);
  if (!parsed.success) return;
  queue = queue.then(() => draw(parsed.data));
});
