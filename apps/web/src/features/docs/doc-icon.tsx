import { Bot, Code, Images, Terminal, Workflow } from "lucide-react";

import { GitHubMark } from "#/features/app-shell/github-mark";

const ICONS = { agent: Bot, code: Code, github: GitHubMark, images: Images, studio: Workflow, terminal: Terminal };

/** An icon for a card in the docs. */
export function DocIcon({ name }: { name: keyof typeof ICONS }) {
  const Icon = ICONS[name];
  return <Icon className="size-4" />;
}
