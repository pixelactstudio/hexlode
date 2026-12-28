/** Where the top bar and the footer lead, besides the tools. */
import { CONTACT_EMAIL, DAMN_LABS_URL, PIXELACT_STUDIO_URL, REPOSITORY_URL } from "#/features/app-shell/constants";

export interface SiteLink {
  label: string;
  href: string;
}

/** The top bar's links after its Tools menu. */
export const HEADER_LINKS: readonly SiteLink[] = [
  { label: "Studio", href: "/studio" },
  { label: "Docs", href: "/docs" },
  { label: "SDK", href: "/docs/sdk" },
  { label: "Guides", href: "/guides" },
];

/** The footer's columns after its tools. */
export const FOOTER_COLUMNS: readonly { title: string; links: readonly SiteLink[] }[] = [
  {
    title: "Build with it",
    links: [
      { label: "Studio", href: "/studio" },
      { label: "Website SDK", href: "/docs/sdk" },
      { label: "Command line", href: "/docs/cli" },
      { label: "GitHub Action", href: "/docs/cli/github-action" },
      { label: "AI agents (MCP)", href: "/docs/cli/mcp" },
    ],
  },
  {
    title: "Resources",
    links: [
      { label: "Docs", href: "/docs" },
      { label: "Guides", href: "/guides" },
      { label: "Source code", href: REPOSITORY_URL },
      { label: "Releases", href: `${REPOSITORY_URL}/releases` },
      { label: "Report a problem", href: `mailto:${CONTACT_EMAIL}?subject=Problem%20with%20Hexlode` },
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

/** The footer's small print. The address is spelled out, since not everyone's mail opens from a link. */
export const LEGAL_LINKS: readonly SiteLink[] = [
  { label: CONTACT_EMAIL, href: `mailto:${CONTACT_EMAIL}` },
  { label: "Privacy", href: "/privacy" },
  { label: "Apache License 2.0", href: `${REPOSITORY_URL}/blob/main/LICENSE` },
  { label: "Codec licences", href: "/licenses/jsquash.txt" },
];
