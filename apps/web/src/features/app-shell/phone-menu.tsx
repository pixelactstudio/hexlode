import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { MobileNav } from "@astryxdesign/core/MobileNav";
import { Menu } from "lucide-react";
import { useState } from "react";

import { HEADER_LINKS, type SiteLink } from "#/features/app-shell/site-links";
import { groupedTools } from "#/features/tools/catalogue";
import { RouterLink } from "#/lib/router-link";

const SECTIONS: { title: string; links: readonly SiteLink[] }[] = [
  { title: "Hexlode", links: HEADER_LINKS },
  ...groupedTools().map(({ group, entries }) => ({
    title: group.label,
    links: entries.map(({ name, href }) => ({ label: name, href })),
  })),
];

/** The top bar's links on a phone, in a drawer. */
export function PhoneMenu() {
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <Button
        label="Menu"
        icon={<Icon icon={Menu} size="sm" />}
        isIconOnly
        variant="ghost"
        size="sm"
        onClick={() => setOpen(true)}
      />
      <MobileNav isOpen={isOpen} onOpenChange={setOpen} header="Menu">
        <nav aria-label="Menu" className="flex flex-col gap-6 pb-6">
          {SECTIONS.map(({ title, links }) => (
            <div key={title} className="flex flex-col">
              <span className="text-secondary px-3 py-1 text-xs font-medium">{title}</span>
              {links.map(({ label, href }) => (
                <RouterLink
                  key={href}
                  href={href}
                  onClick={() => setOpen(false)}
                  className="text-primary hover:bg-overlay-hover rounded-md px-3 py-2.5 text-sm no-underline"
                >
                  {label}
                </RouterLink>
              ))}
            </div>
          ))}
        </nav>
      </MobileNav>
    </>
  );
}
