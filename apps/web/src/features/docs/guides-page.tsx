import { List, ListItem } from "@astryxdesign/core/List";
import { VStack } from "@astryxdesign/core/Stack";
import { Heading, Text } from "@astryxdesign/core/Text";

import { PROSE_WIDTH } from "#/features/app-shell/constants";
import { PageColumn } from "#/features/app-shell/page-column";
import { GUIDE_SLUGS } from "#/features/docs/constants";
import { SEO_PAGES } from "#/features/seo/constants";

export function GuidesPage() {
  return (
    <PageColumn>
      <VStack gap={6} width="100%" maxWidth={PROSE_WIDTH}>
        <VStack gap={3}>
          <Heading level={1}>{SEO_PAGES.guides.title}</Heading>
          <Text type="body" as="p" color="secondary">
            {SEO_PAGES.guides.description}
          </Text>
        </VStack>
        <List hasDividers>
          {GUIDE_SLUGS.map((slug) => (
            <ListItem
              key={slug}
              href={SEO_PAGES[`guide-${slug}`].path}
              label={SEO_PAGES[`guide-${slug}`].title}
              description={SEO_PAGES[`guide-${slug}`].description}
            />
          ))}
        </List>
      </VStack>
    </PageColumn>
  );
}
