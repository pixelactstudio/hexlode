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
    <PageColumn>
      <header className="flex flex-col gap-3">
        <Heading level={1} type="display-2">
          Guides
        </Heading>
        <Text type="large" weight="normal" color="secondary">
          Real jobs, real photos and measured results.
        </Text>
      </header>
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {first ? (
          <div className="sm:col-span-full">
            <GuideCard guide={first} isLarge />
          </div>
        ) : null}
        {others.map((guide) => (
          <GuideCard key={guide.slug} guide={guide} />
        ))}
      </div>
    </PageColumn>
  );
}
