import {
  Bot,
  Code,
  Cpu,
  Eraser,
  FileJson,
  FileText,
  Folder,
  FormInput,
  Globe,
  HardDrive,
  Images,
  Link2,
  MapPin,
  MessageSquare,
  PackageCheck,
  Repeat2,
  Scaling,
  Server,
  ShieldCheck,
  Terminal,
  User,
  Workflow,
} from "lucide-react";

import { GitHubMark } from "#/features/app-shell/github-mark";

/** The icons the docs' text names. */
export const DOC_ICONS = {
  agent: Bot,
  browser: Globe,
  chat: MessageSquare,
  code: Code,
  convert: Repeat2,
  disk: HardDrive,
  document: FileText,
  engine: Cpu,
  file: FileJson,
  folder: Folder,
  form: FormInput,
  github: GitHubMark,
  images: Images,
  link: Link2,
  location: MapPin,
  output: PackageCheck,
  resize: Scaling,
  safe: ShieldCheck,
  server: Server,
  strip: Eraser,
  studio: Workflow,
  terminal: Terminal,
  user: User,
};

export type DocIconName = keyof typeof DOC_ICONS;

/** An icon for a card in the docs. */
export function DocIcon({ name }: { name: DocIconName }) {
  const Icon = DOC_ICONS[name];
  return <Icon className="size-4" />;
}
