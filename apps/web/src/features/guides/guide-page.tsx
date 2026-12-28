import { ArrowLeft } from "lucide-react";
import { Suspense, use } from "react";

import { PageColumn } from "#/features/app-shell/page-column";
import { REPOSITORY_URL } from "#/features/app-shell/constants";
import { MDX_COMPONENTS } from "#/features/docs/mdx-components";
import { GUIDES_SOURCE_PATH, MORE_GUIDES, PICTURES_URL } from "#/features/guides/constants";
import { GuideCard, GuideCover, GuideFacts } from "#/features/guides/guide-card";
import { GUIDES } from "#/features/guides/list";
import { guides } from "#/features/guides/source";
import type { Guide } from "#/features/guides/types";
import { usePageView } from "#/features/usage/use-page-view";
import { RouterLink } from "#/lib/router-link";

function Article({ slug }: { slug: string }) {
  const page = guides.getPage(`${slug}.mdx`);
  if (!page) return null;
  const { toc } = use(page.load());
  const Body = page.body;
  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_14rem] lg:gap-12 xl:grid-cols-[1fr_minmax(0,48rem)_1fr]">
      <div className="prose text-primary max-w-none min-w-0 xl:col-start-2">
        <Body components={MDX_COMPONENTS} />
      </div>
      <nav aria-label="In this guide" className="hidden lg:block">
        <div className="border-border sticky top-20 flex max-w-56 flex-col gap-2.5 border-l pl-5 text-sm">
          <span className="text-primary font-medium">In this guide</span>
          {toc
            .filter(({ depth }) => depth === 2)
            .map(({ url, title }) => (
              <a key={url} href={url} className="text-secondary hover:text-primary no-underline transition-colors">
                {title}
              </a>
            ))}
        </div>
      </nav>
    </div>
  );
}

/** One guide, as an article: its picture, its text, and what to read next. */
export function GuidePage({ guide }: { guide: Guide }) {
  usePageView({ page: "guides", doc: `/guides/${guide.slug}` });
  const position = GUIDES.findIndex(({ slug }) => slug === guide.slug);
  const next = [...GUIDES.slice(position + 1), ...GUIDES.slice(0, position)].slice(0, MORE_GUIDES);
  return (
    <PageColumn>
      <article className="site-article flex flex-col gap-12">
        <header className="grid gap-8 lg:grid-cols-[5fr_7fr] lg:items-center lg:gap-14">
          <div className="flex flex-col gap-5">
            <RouterLink
              href="/guides"
              className="text-secondary hover:text-primary flex w-fit items-center gap-1.5 text-sm no-underline transition-colors"
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
              All guides
            </RouterLink>
            <h1 className="text-primary m-0 text-4xl font-bold tracking-tight text-balance xl:text-5xl">
              {guide.title}
            </h1>
            <p className="text-secondary m-0 text-xl leading-relaxed text-pretty">{guide.description}</p>
            <GuideFacts guide={guide} />
          </div>
          <GuideCover guide={guide} isEager className="border-border rounded-lg border" />
        </header>
        <Suspense>
          <Article slug={guide.slug} />
        </Suspense>
        <div className="text-secondary mx-auto flex w-full max-w-3xl flex-wrap gap-x-6 gap-y-2 text-sm">
          <a
            href={`${REPOSITORY_URL}/edit/main/${GUIDES_SOURCE_PATH}/${guide.slug}.mdx`}
            target="_blank"
            rel="noreferrer"
            className="hover:text-primary text-inherit"
          >
            Found a mistake? Edit this guide
          </a>
          <a href={PICTURES_URL} target="_blank" rel="noreferrer" className="hover:text-primary text-inherit">
            Photos: NASA and The Met
          </a>
        </div>
      </article>
      <section aria-label="More guides" className="border-border flex flex-col gap-6 border-t pt-10">
        <h2 className="text-primary m-0 text-2xl font-semibold tracking-tight">Keep reading</h2>
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {next.map((other) => (
            <GuideCard key={other.slug} guide={other} />
          ))}
        </div>
      </section>
    </PageColumn>
  );
}
