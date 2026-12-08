import { filesEntry } from "@hexlode/format";
import { defineNode } from "#/nodes/define-node";

export const filesNode = defineNode(filesEntry, {
  async run() {
    throw new Error("Files has no input to process.");
  },
});
