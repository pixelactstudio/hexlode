import { DAMN_LABS_URL, PIXELACT_STUDIO_URL } from "#/features/app-shell/constants";
import { HexlodeMark } from "#/features/app-shell/hexlode-mark";
import { type PageShape, SHAPE_WIDTHS } from "#/features/app-shell/pages";
import { FOOTER_COLUMNS, type SiteLink } from "#/features/app-shell/site-links";
import { groupedTools } from "#/features/tools/catalogue";
import { RouterLink } from "#/lib/router-link";

const TOOL_LINKS: SiteLink[] = [
  ...groupedTools().flatMap(({ entries }) => entries.map(({ name, href }) => ({ label: name, href }))),
  { label: "Studio", href: "/studio" },
];

function FooterLink({ href, label }: SiteLink) {
  const external = href.startsWith("http") || href.endsWith(".txt");
  return (
    <RouterLink
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noreferrer" : undefined}
      className="text-secondary hover:text-primary w-fit py-1 text-base no-underline transition-colors"
    >
      {label}
    </RouterLink>
  );
}

/** A titled list of links. A wide one takes two columns. */
function FooterColumn({
  title,
  links,
  isWide = false,
}: {
  title: string;
  links: readonly SiteLink[];
  isWide?: boolean;
}) {
  return (
    <div className={`flex flex-col ${isWide ? "col-span-2" : ""}`}>
      <span className="text-primary py-1 text-base font-medium">{title}</span>
      <div className={isWide ? "columns-2 gap-x-8 *:flex" : "flex flex-col"}>
        {links.map((link) => (
          <FooterLink key={link.href} {...link} />
        ))}
      </div>
    </div>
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
      <div className={`${SHAPE_WIDTHS[shape]} grid gap-x-16 gap-y-10 px-4 py-12 sm:px-6 lg:grid-cols-[1fr_3fr]`}>
        <div className="flex max-w-xs flex-col gap-4">
          <RouterLink
            href="/"
            aria-label="Hexlode home"
            className="text-primary flex w-fit items-center gap-2 text-lg font-semibold no-underline"
          >
            <HexlodeMark />
            Hexlode
          </RouterLink>
          <p className="text-secondary m-0 leading-relaxed">
            Image tools that run in your browser, in your own website and on the command line. Free and open source.
          </p>
          <p className="text-secondary m-0 leading-relaxed">
            Built by <MakerLink href={DAMN_LABS_URL} label="Damn Labs" />, a{" "}
            <MakerLink href={PIXELACT_STUDIO_URL} label="Pixelact Studio" /> product.
          </p>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-x-8 gap-y-10 sm:grid-cols-5">
          <FooterColumn title="Tools" links={TOOL_LINKS} isWide />
          {FOOTER_COLUMNS.map((column) => (
            <FooterColumn key={column.title} {...column} />
          ))}
        </nav>
      </div>
    </footer>
  );
}
