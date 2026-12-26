/** The text of the docs pages. Their code samples are checked against the code by the tests. */
import type { GuideSlug } from "#/features/docs/constants";
import aiAgent from "#/features/docs/content/ai-agent.md?raw";
import buildAPipeline from "#/features/docs/content/build-a-pipeline.md?raw";
import commandLine from "#/features/docs/content/command-line.md?raw";
import compressAFolder from "#/features/docs/content/compress-a-folder.md?raw";
import githubAction from "#/features/docs/content/github-action.md?raw";
import processBeforeUpload from "#/features/docs/content/process-before-upload.md?raw";
import sdk from "#/features/docs/content/sdk.md?raw";

export const SDK_DOC = sdk;

export const GUIDES: Record<GuideSlug, string> = {
  "compress-a-folder": compressAFolder,
  "build-a-pipeline": buildAPipeline,
  "process-before-upload": processBeforeUpload,
  "github-action": githubAction,
  "command-line": commandLine,
  "ai-agent": aiAgent,
};
