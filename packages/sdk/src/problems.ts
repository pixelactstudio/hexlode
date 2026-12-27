/** What is wrong with a pipeline, in words for the developer who gave it. */
import type { PipelineProblem } from "#/types";

/** One line for each problem: its place in the file, then what is wrong. */
export function problemLines(problems: readonly PipelineProblem[]) {
  return problems.map(
    ({ level, path, message }) => `  ${level === "warning" ? "warning: " : ""}${path ? `${path}: ` : ""}${message}`,
  );
}

const logged = new Set<string>();

/** Writes a pipeline's problems to the console, once for each pipeline on a page that gives it many times. */
export function logProblems(summary: string, problems: readonly PipelineProblem[]) {
  const text = [`Hexlode: ${summary}`, ...problemLines(problems)].join("\n");
  if (logged.has(text)) return;
  logged.add(text);
  console.error(text);
}
