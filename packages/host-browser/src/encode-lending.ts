/**
 * The worker side of encoding on another worker. A worker offers an encode to the main thread,
 * which lends it an idle worker or declines (see `pool-host.ts`). Encodes here when it declines,
 * when the other worker crashes, and for images too small to be worth sending.
 */
import { createId, type OverlapSignals } from "@hexlode/core/engine";
import type { Codecs } from "@hexlode/core/images";
import { MIN_LENT_PIXELS } from "#/constants";
import type { LendingReply, WorkerResponse } from "#/worker-protocol";

type Post = (message: WorkerResponse, transfer?: Transferable[]) => void;

export function createEncodeLending(post: Post, encodeHere: Codecs["encode"]) {
  const waiting = new Map<string, (reply: LendingReply) => void>();
  const ask = (workId: string, message: WorkerResponse, transfer?: Transferable[]) =>
    new Promise<LendingReply>((resolve) => {
      waiting.set(workId, resolve);
      post(message, transfer);
    });

  return {
    /** Passes on the main thread's answer to the encode it belongs to. */
    receive(reply: LendingReply) {
      const resolve = waiting.get(reply.workId);
      waiting.delete(reply.workId);
      resolve?.(reply);
    },
    /** An encoder that uses another worker when one is idle, and tells the flow when it does. */
    encoder({ handedOver, waited }: OverlapSignals): Codecs["encode"] {
      return async (settings, pixels) => {
        const { width, height } = pixels;
        if (width * height < MIN_LENT_PIXELS) return encodeHere(settings, pixels);
        const workId = createId();
        const offered = await ask(workId, { type: "offer", workId });
        if (offered.type !== "lent") return encodeHere(settings, pixels);
        const sent = performance.now();
        // A copy: later nodes still read these pixels, and so does this worker if the other crashes.
        const data = pixels.data.slice();
        const message = { type: "encode" as const, workId, settings, pixels: { data, width, height } };
        const answer = ask(workId, message, [data.buffer]);
        handedOver();
        const reply = await answer;
        if (reply.type === "encoded") {
          waited(performance.now() - sent - reply.ms);
          return reply.bytes;
        }
        waited(performance.now() - sent);
        // The helper's error name survives, so the item is reported as the helper saw it.
        if (reply.type === "encode-failed") throw Object.assign(new Error(reply.message), reply.fault);
        return encodeHere(settings, pixels);
      };
    },
  };
}
