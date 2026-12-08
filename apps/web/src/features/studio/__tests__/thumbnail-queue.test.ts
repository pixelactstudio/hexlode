import { describe, expect, it } from "vite-plus/test";

import { createThumbnailQueue } from "#/features/studio/thumbnail-queue";

/** A thumbnailer stand-in that answers when told to, recording what it was asked for. */
function manualRender() {
  const asked: string[] = [];
  const answers: Array<(blob: Blob) => void> = [];
  const fails: Array<(reason: Error) => void> = [];
  return {
    asked,
    render: (_file: Blob, name: string) =>
      new Promise<Blob>((resolve, reject) => {
        asked.push(name);
        answers.push(resolve);
        fails.push(reject);
      }),
    answer: (index: number) => answers[index](new Blob([`png ${index}`], { type: "image/png" })),
    fail: (index: number) => fails[index](new Error("Cannot draw")),
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createThumbnailQueue", () => {
  it("draws one image at a time, the most recently wanted first", async () => {
    const worker = manualRender();
    const thumbnails = createThumbnailQueue(worker.render);
    const seen: Record<string, string | null> = {};
    for (const name of ["a", "b", "c"]) {
      thumbnails.want(name, new Blob([name]), name, (url) => {
        seen[name] = url;
      });
    }
    expect(worker.asked).toEqual(["a"]);
    worker.answer(0);
    await tick();
    expect(seen.a).toMatch(/^blob:/);
    expect(worker.asked).toEqual(["a", "c"]);
    worker.fail(1);
    await tick();
    expect(seen.c).toBeNull();
    expect(worker.asked).toEqual(["a", "c", "b"]);
    thumbnails.dispose();
  });

  it("can draw in the order asked for, for a grid read from the top", async () => {
    const worker = manualRender();
    const thumbnails = createThumbnailQueue(worker.render, { first: "oldest" });
    for (const name of ["a", "b", "c"]) thumbnails.want(name, new Blob([name]), name, () => {});
    worker.answer(0);
    await tick();
    worker.answer(1);
    await tick();
    expect(worker.asked).toEqual(["a", "b", "c"]);
    thumbnails.dispose();
  });

  it("never draws an image scrolled away before its turn, and keeps drawn ones", async () => {
    const worker = manualRender();
    const thumbnails = createThumbnailQueue(worker.render);
    thumbnails.want("a", new Blob(["a"]), "a", () => {});
    const leave = thumbnails.want("b", new Blob(["b"]), "b", () => {});
    leave();
    worker.answer(0);
    await tick();
    expect(worker.asked).toEqual(["a"]);
    let again: string | null | undefined;
    thumbnails.want("a", new Blob(["a"]), "a", (url) => {
      again = url;
    });
    expect(again).toMatch(/^blob:/);
    expect(worker.asked).toEqual(["a"]);
    thumbnails.dispose();
  });

  it("drops the oldest drawn images past its limit, but not ones on screen", async () => {
    const worker = manualRender();
    const thumbnails = createThumbnailQueue(worker.render, { keep: 1 });
    const leaveA = thumbnails.want("a", new Blob(["a"]), "a", () => {});
    worker.answer(0);
    await tick();
    leaveA();
    thumbnails.want("b", new Blob(["b"]), "b", () => {});
    worker.answer(1);
    await tick();
    thumbnails.want("c", new Blob(["c"]), "c", () => {});
    worker.answer(2);
    await tick();
    // a left the screen and was pushed out, so it is drawn again; b and c are on screen and kept.
    thumbnails.want("a", new Blob(["a"]), "a", () => {});
    thumbnails.want("b", new Blob(["b"]), "b", () => {});
    expect(worker.asked).toEqual(["a", "b", "c", "a"]);
    thumbnails.dispose();
  });
});
