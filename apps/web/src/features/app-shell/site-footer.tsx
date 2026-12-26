import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";

import { DAMN_LABS_URL, REPOSITORY_URL } from "#/features/app-shell/constants";
import type { PageShape } from "#/features/app-shell/pages";
import { RouterLink } from "#/lib/router-link";

const LINKS = [
  { label: "Docs", href: "/docs/sdk" },
  { label: "Guides", href: "/guides" },
  { label: "Privacy", href: "/privacy" },
  { label: "Codec licences", href: "/licenses/jsquash.txt" },
  { label: "GitHub", href: REPOSITORY_URL },
  { label: "Report a problem", href: `${REPOSITORY_URL}/issues/new/choose` },
];

function FooterLink({ href, label }: { href: string; label: string }) {
  const external = href.startsWith("http") || href.endsWith(".txt");
  return (
    <RouterLink
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noreferrer" : undefined}
      className="text-secondary hover:text-primary text-sm no-underline transition-colors"
    >
      {label}
    </RouterLink>
  );
}

/** One line: what Hexlode is, who makes it, and the links every page needs. */
export function SiteFooter({ shape }: { shape: PageShape }) {
  return (
    <footer className="border-border border-t">
      <span
        className={`${shape === "tool" ? "max-w-[1800px]" : "max-w-[calc(1080px_+_48px)]"} mx-auto flex w-full flex-col gap-2 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6`}
      >
        <Text type="supporting">
          Open source under the Apache License 2.0. Made by{" "}
          <a
            href={DAMN_LABS_URL}
            target="_blank"
            rel="noreferrer"
            className="text-primary decoration-border-strong underline underline-offset-4 hover:decoration-current"
          >
            Damn Labs
          </a>
          .
        </Text>
        <HStack gap={4} wrap="wrap">
          {LINKS.map((link) => (
            <FooterLink key={link.href} {...link} />
          ))}
        </HStack>
      </span>
    </footer>
  );
}
