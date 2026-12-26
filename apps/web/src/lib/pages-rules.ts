/**
 * How Cloudflare Pages reads `_redirects` and `_headers`, for the local static server and the tests.
 * Only what Hexlode's files use: a splat, `:placeholders` and whole-path rules. This file imports
 * nothing, so Node runs it as it is.
 */
export interface RedirectRule {
  from: string;
  to: string;
  status: number;
}

export interface HeaderRule {
  from: string;
  headers: [name: string, value: string][];
}

/** A rule's path as a pattern: `*` takes anything, `:name` one path segment or part of one. */
export function rulePattern(from: string) {
  const escaped = from
    .split("*")
    .map((part) => part.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${escaped.replace(/:[A-Za-z]\w*/g, "[^/]+")}$`);
}

const meaningful = (line: string) => line.trim() !== "" && !line.trim().startsWith("#");

export function parseRedirects(text: string): RedirectRule[] {
  return text
    .split("\n")
    .filter(meaningful)
    .map((line) => {
      const [from = "", to = "", status = "302"] = line.trim().split(/\s+/);
      return { from, to, status: Number(status) };
    });
}

/** A path on its own line starts a rule; the indented lines under it are its headers. */
export function parseHeaders(text: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  for (const line of text.split("\n").filter(meaningful)) {
    if (!/^\s/.test(line)) {
      rules.push({ from: line.trim(), headers: [] });
      continue;
    }
    const colon = line.indexOf(":");
    rules.at(-1)?.headers.push([line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()]);
  }
  return rules;
}
