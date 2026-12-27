import { Icon } from "@astryxdesign/core/Icon";
import { TopNavMegaMenu, TopNavMegaMenuItem } from "@astryxdesign/core/TopNav";

import { groupedTools } from "#/features/tools/catalogue";

const GROUPS = groupedTools();

/** The top bar's menu of every tool, in the home page's groups. */
export function ToolsMenu() {
  return (
    <TopNavMegaMenu
      label="Tools"
      items={
        <div className="col-span-2 grid w-[min(56rem,calc(100vw-4rem))] grid-cols-3 gap-x-2">
          {GROUPS.map(({ group, entries }) => (
            <div key={group.label} className="flex flex-col">
              <span className="text-secondary px-3 py-2 text-xs font-medium">{group.label}</span>
              {entries.map(({ id, name, summary, href, icon }) => (
                <TopNavMegaMenuItem
                  key={id}
                  title={name}
                  description={summary}
                  href={href}
                  icon={<Icon icon={icon} size="sm" color="inherit" />}
                />
              ))}
            </div>
          ))}
        </div>
      }
    />
  );
}
