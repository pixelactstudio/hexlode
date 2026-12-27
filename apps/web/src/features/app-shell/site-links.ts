/** Where the top bar and the footer lead, besides the tools. */
import { DAMN_LABS_URL, PIXELACT_STUDIO_URL, REPOSITORY_URL } from "#/features/app-shell/constants";

export interface SiteLink {
  label: string;
  href: string;
}

/** The top bar's links after its Tools menu. */
export const HEADER_LINKS: readonly SiteLink[] = [
  { label: "Studio", href: "/studio" },
  { label: "Docs", href: "/docs" },
  { label: "SDK", href: "/docs/sdk" },
];

/** The footer's columns after its tools. */
export const FOOTER_COLUMNS: readonly { title: string; links: readonly SiteLink[] }[] = [
  {
    title: "Build with it",
    links: [
      { label: "Docs", href: "/docs" },
      { label: "Website SDK", href: "/docs/sdk" },
      { label: "Command line", href: "/docs/cli" },
      { label: "GitHub Action", href: "/docs/cli/github-action" },
      { label: "AI agents (MCP)", href: "/docs/cli/mcp" },
      { label: "Self-hosting", href: "/docs/self-hosting" },
    ],
  },
  {
    title: "Open source",
    links: [
      { label: "Source", href: REPOSITORY_URL },
      { label: "Releases", href: `${REPOSITORY_URL}/releases` },
      { label: "Report a problem", href: `${REPOSITORY_URL}/issues/new/choose` },
      { label: "Apache License 2.0", href: `${REPOSITORY_URL}/blob/main/LICENSE` },
      { label: "Codec licences", href: "/licenses/jsquash.txt" },
      { label: "Privacy", href: "/privacy" },
    ],
  },
  {
    title: "Damn Labs",
    links: [
      { label: "All projects", href: DAMN_LABS_URL },
      { label: "Commitscape", href: "https://commitscape.com" },
      { label: "EnvSift", href: "https://envsift.damnlabs.com" },
      { label: "Pocketop", href: "https://pocketop.damnlabs.com" },
      { label: "Pixelact Studio", href: PIXELACT_STUDIO_URL },
    ],
  },
];
