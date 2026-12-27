import { Heading, Text } from "@astryxdesign/core/Text";

import { PageColumn } from "#/features/app-shell/page-column";
import { GuideCard } from "#/features/guides/guide-card";
import { GUIDES } from "#/features/guides/list";
import { usePageView } from "#/features/usage/use-page-view";

/** Every guide, the first one large. */
export function GuidesPage() {
  usePageView({ page: "guides" });
  const [first, ...others] = GUIDES;
  return (
    <PageColumn gap={10}>
      <header className="flex flex-col gap-3 pt-4">
        <Heading level={1} type="display-2">
          Guides
        </Heading>
        <Text type="large" weight="normal" color="secondary">
          Real jobs, real photos and measured results.
        </Text>
      </header>
      {first ? <GuideCard guide={first} isLarge /> : null}
      <div className="grid gap-x-8 gap-y-12 pb-6 sm:grid-cols-2 lg:grid-cols-3">
        {others.map((guide) => (
          <GuideCard key={guide.slug} guide={guide} />
        ))}
      </div>
    </PageColumn>
  );
}
