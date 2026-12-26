import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Link } from "@astryxdesign/core/Link";
import { Markdown } from "@astryxdesign/core/Markdown";
import { VStack } from "@astryxdesign/core/Stack";
import { Heading, Text } from "@astryxdesign/core/Text";

import { PROSE_WIDTH } from "#/features/app-shell/constants";
import { PageColumn } from "#/features/app-shell/page-column";
import { SEO_PAGES } from "#/features/seo/constants";
import type { SeoPage } from "#/features/seo/types";

/** Long lines wrap, so a sample reads on a phone without scrolling sideways. */
function Sample({ code, language }: { code: string; language?: string }) {
  return <CodeBlock code={code} language={language} size="sm" width="100%" isWrapped hasCopyButton />;
}

/** A docs page: the title and description search engines see, then its text. */
export function DocPage({ page, body, isGuide = false }: { page: SeoPage; body: string; isGuide?: boolean }) {
  const { title, description } = SEO_PAGES[page];
  return (
    <PageColumn>
      <VStack gap={6} width="100%" maxWidth={PROSE_WIDTH}>
        {isGuide ? (
          <Link href="/guides" type="supporting" color="secondary" isStandalone>
            All guides
          </Link>
        ) : null}
        <VStack gap={3}>
          <Heading level={1}>{title}</Heading>
          <Text type="body" as="p" color="secondary">
            {description}
          </Text>
        </VStack>
        <Markdown components={{ code: Sample }}>{body}</Markdown>
      </VStack>
    </PageColumn>
  );
}
