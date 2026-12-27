import { DAMN_LABS_URL, PIXELACT_STUDIO_URL } from "#/features/app-shell/constants";
import { HexlodeMark } from "#/features/app-shell/hexlode-mark";
import { type PageShape, SHAPE_WIDTHS } from "#/features/app-shell/pages";
import { FOOTER_COLUMNS, LEGAL_LINKS, type SiteLink } from "#/features/app-shell/site-links";
import { groupedTools } from "#/features/tools/catalogue";
import { RouterLink } from "#/lib/router-link";

/** The tools in the home page's groups, then the rest of the site. */
const COLUMNS = [
  ...groupedTools().map(({ group, entries }) => ({
    title: group.label,
    links: entries.map(({ name, href }) => ({ label: name, href })),
  })),
  ...FOOTER_COLUMNS,
];

function FooterLink({ href, label }: SiteLink) {
  const external = href.startsWith("http") || href.endsWith(".txt");
  return (
    <RouterLink
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noreferrer" : undefined}
      className="text-secondary hover:text-primary short:py-0.5 w-fit py-1 text-base whitespace-nowrap no-underline transition-colors"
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
      <div className={`${SHAPE_WIDTHS[shape]} short:gap-4 short:py-4 flex flex-col gap-6 px-4 py-8 sm:px-6`}>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-3 lg:flex lg:justify-between">
          {COLUMNS.map(({ title, links }) => (
            <div key={title} className="flex flex-col">
              <span className="text-primary short:py-0.5 py-1 text-base font-medium whitespace-nowrap">{title}</span>
              {links.map((link) => (
                <FooterLink key={link.href} {...link} />
              ))}
            </div>
          ))}
        </nav>
        <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
          <p className="text-secondary m-0 flex flex-wrap items-center gap-x-3 gap-y-2">
            <RouterLink
              href="/"
              aria-label="Hexlode home"
              className="text-primary flex w-fit items-center gap-2 font-semibold no-underline"
            >
              <HexlodeMark />
              Hexlode
            </RouterLink>
            <span>
              Built by <MakerLink href={DAMN_LABS_URL} label="Damn Labs" />, a{" "}
              <MakerLink href={PIXELACT_STUDIO_URL} label="Pixelact Studio" /> product.
            </span>
          </p>
          <div className="flex flex-wrap gap-x-5">
            {LEGAL_LINKS.map((link) => (
              <FooterLink key={link.href} {...link} />
            ))}
          </div>
        </div>
      </div>
    </footer>
  );
}
