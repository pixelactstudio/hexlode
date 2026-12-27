import { DAMN_LABS_URL, PIXELACT_STUDIO_URL } from "#/features/app-shell/constants";
import { HexlodeMark } from "#/features/app-shell/hexlode-mark";
import { type PageShape, SHAPE_WIDTHS } from "#/features/app-shell/pages";
import { FOOTER_COLUMNS, type SiteLink } from "#/features/app-shell/site-links";
import { groupedTools } from "#/features/tools/catalogue";
import { RouterLink } from "#/lib/router-link";

const COLUMNS = [
  {
    title: "Tools",
    links: [
      { label: "Studio", href: "/studio" },
      ...groupedTools().flatMap(({ entries }) => entries.map(({ name, href }) => ({ label: name, href }))),
    ],
  },
  ...FOOTER_COLUMNS,
];

function FooterLink({ href, label }: SiteLink) {
  const external = href.startsWith("http") || href.endsWith(".txt");
  return (
    <RouterLink
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noreferrer" : undefined}
      className="text-secondary hover:text-primary w-fit py-1 text-sm no-underline transition-colors"
    >
      {label}
    </RouterLink>
  );
}

function MakerLink({ href, label }: SiteLink) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-primary decoration-border-strong font-medium underline underline-offset-4 hover:decoration-current"
    >
      {label}
    </a>
  );
}

/** What Hexlode is, who makes it, and a way to every part of the site. */
export function SiteFooter({ shape }: { shape: PageShape }) {
  return (
    <footer className="border-border border-t">
      <div className={`${SHAPE_WIDTHS[shape]} grid gap-x-16 gap-y-10 px-4 py-12 sm:px-6 lg:grid-cols-[1fr_2.4fr]`}>
        <div className="text-secondary flex max-w-xs flex-col gap-4 text-sm">
          <RouterLink
            href="/"
            aria-label="Hexlode home"
            className="text-primary flex w-fit items-center gap-2 text-base font-semibold no-underline"
          >
            <HexlodeMark />
            Hexlode
          </RouterLink>
          <p className="m-0 leading-relaxed">
            Image tools that run in your browser, in your own website and on the command line. Free and open source.
          </p>
          <p className="m-0 leading-relaxed">
            Built by <MakerLink href={DAMN_LABS_URL} label="Damn Labs" />, a{" "}
            <MakerLink href={PIXELACT_STUDIO_URL} label="Pixelact Studio" /> product.
          </p>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-x-8 gap-y-10 sm:grid-cols-4">
          {COLUMNS.map(({ title, links }) => (
            <div key={title} className="flex flex-col">
              <span className="text-primary py-1 text-sm font-medium">{title}</span>
              {links.map((link) => (
                <FooterLink key={link.href} {...link} />
              ))}
            </div>
          ))}
        </nav>
      </div>
    </footer>
  );
}
