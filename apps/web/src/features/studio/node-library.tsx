import { Button } from "@astryxdesign/core/Button";
import { DropdownMenu, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@astryxdesign/core/DropdownMenu";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { HoverCard } from "@astryxdesign/core/HoverCard";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Item } from "@astryxdesign/core/Item";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Token } from "@astryxdesign/core/Token";
import { ListFilter, PanelLeftClose, PanelLeftOpen, Search } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";

import { IconTile } from "#/features/app-shell/icon-tile";
import { describeTypes, type NodeCategory } from "@hexlode/format";
import type { AnyNodeDefinition, NodeRegistry } from "@hexlode/core/engine";
import { LIBRARY_RAIL_WIDTH, LIBRARY_WIDTH, NODE_DRAG_TYPE, PANEL_FADE_SECONDS } from "#/features/studio/constants";
import { CATEGORIES, NODE_ICONS, toneOf } from "#/features/studio/node-ui";

const ALL = "all";

function accepts(definition: AnyNodeDefinition) {
  try {
    return describeTypes(definition.accepts(definition.defaults as never));
  } catch {
    return null;
  }
}

/** What a node does and what it takes, shown when the pointer rests on it. */
function NodeDetails({ definition }: { definition: AnyNodeDefinition }) {
  const takes = definition.hasInput ? accepts(definition) : null;
  return (
    <VStack gap={1} maxWidth={260}>
      <Text type="label" weight="semibold">
        {definition.label}
      </Text>
      <Text type="supporting">{definition.description}</Text>
      {takes ? <Text type="supporting">{`Takes ${takes}.`}</Text> : null}
    </VStack>
  );
}

/** Lets a node be dragged onto the canvas; the control inside adds it on click. */
function Draggable({ type, children }: { type: string; children: React.ReactNode }) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dragging is a pointer shortcut; the button inside is the accessible way to add the node.
    <span
      draggable
      className="block cursor-grab rounded-md"
      onDragStart={(event) => {
        event.dataTransfer.setData(NODE_DRAG_TYPE, type);
        event.dataTransfer.effectAllowed = "copy";
      }}
    >
      {children}
    </span>
  );
}

/** The narrow rail the library folds into: one icon per node, with its name on hover. */
function LibraryRail({
  nodes,
  onAdd,
  onExpand,
}: {
  nodes: AnyNodeDefinition[];
  onAdd: (type: string, method: "click" | "search") => void;
  onExpand: () => void;
}) {
  return (
    <>
      <span className="flex shrink-0 justify-center pt-2">
        <IconButton
          label="Show the node library"
          tooltip="Show nodes"
          icon={<PanelLeftOpen size={16} />}
          variant="ghost"
          size="sm"
          onClick={onExpand}
        />
      </span>
      <span className="bg-border mx-auto my-2 block h-px w-6 shrink-0" />
      <div className="min-h-0 flex-1 [scrollbar-width:none] overflow-y-auto pb-2">
        <VStack gap={1} hAlign="center">
          {nodes.map((node) => {
            const icon = NODE_ICONS[node.type];
            return (
              <Draggable key={node.type} type={node.type}>
                <IconButton
                  label={`Add ${node.label}`}
                  tooltip={node.label}
                  icon={icon ? <IconTile icon={icon} tone={toneOf(node.category)} size="sm" /> : null}
                  variant="ghost"
                  onClick={() => onAdd(node.type, "click")}
                />
              </Draggable>
            );
          })}
        </VStack>
      </div>
    </>
  );
}

/**
 * Every node type by category. Search by name or description, narrow to one category with the
 * filter menu, then click a node to add it or drag it onto the canvas; Enter adds the first match.
 * The title and search stay while the list scrolls. The library folds into a rail of icons to give
 * the canvas more room, and cross-fades while the panel around it changes width.
 */
export function NodeLibrary({
  registry,
  onAdd,
  hasFiles,
  isCollapsed,
  onCollapsedChange,
}: {
  registry: NodeRegistry;
  onAdd: (type: string, method: "click" | "search") => void;
  hasFiles: boolean;
  isCollapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<NodeCategory | typeof ALL>(ALL);
  const search = query.trim().toLocaleLowerCase();
  const all = registry.list().filter((node) => !(node.type === "files" && hasFiles));
  const used = CATEGORIES.filter((entry) => all.some((node) => node.category === entry.id));
  const chosen = used.find((entry) => entry.id === category);
  const available = all
    .filter((node) => category === ALL || node.category === category)
    .filter(
      (node) =>
        !search ||
        node.label.toLocaleLowerCase().includes(search) ||
        node.description.toLocaleLowerCase().includes(search),
    );
  const groups = used
    .map((entry) => ({ ...entry, nodes: available.filter((node) => node.category === entry.id) }))
    .filter((group) => group.nodes.length > 0);
  /** What Enter adds: the first node shown. */
  const first = search ? groups[0]?.nodes[0]?.type : undefined;

  const list = (
    <>
      <span className="block shrink-0 px-3 pt-3 pb-2">
        <VStack gap={3}>
          <HStack gap={1} vAlign="center" hAlign="between">
            <Text type="label" weight="semibold">
              Nodes
            </Text>
            <IconButton
              label="Hide the node library"
              tooltip="Hide nodes"
              icon={<PanelLeftClose size={16} />}
              variant="ghost"
              size="sm"
              onClick={() => onCollapsedChange(true)}
            />
          </HStack>
          <HStack gap={1} vAlign="center">
            <span className="min-w-0 flex-1">
              <TextInput
                label="Find a node"
                isLabelHidden
                placeholder="Find a node"
                size="sm"
                startIcon={Search}
                value={query}
                hasClear
                onChange={setQuery}
                onEnter={() => {
                  if (first) onAdd(first, "search");
                }}
              />
            </span>
            <DropdownMenu
              button={{
                label: chosen ? `Filter: ${chosen.label}` : "Filter by category",
                icon: <Icon icon={ListFilter} size="sm" />,
                isIconOnly: true,
                variant: chosen ? "secondary" : "ghost",
                size: "sm",
                tooltip: "Filter",
              }}
              hasChevron={false}
              menuWidth={200}
              placement="below"
            >
              <DropdownMenuRadioGroup
                aria-label="Category"
                value={category}
                onChange={(value) => setCategory(value as NodeCategory | typeof ALL)}
              >
                <DropdownMenuRadioItem value={ALL} label="All nodes" />
                {used.map((entry) => (
                  <DropdownMenuRadioItem key={entry.id} value={entry.id} label={entry.label} />
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenu>
          </HStack>
          {chosen ? (
            <HStack>
              <Token label={chosen.label} size="sm" color={chosen.tone} onRemove={() => setCategory(ALL)} />
            </HStack>
          ) : null}
        </VStack>
      </span>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {groups.map((group) => (
          <VStack key={group.id} gap={0.5}>
            {/* Stays at the top while its category scrolls under it. */}
            <span className="bg-surface sticky top-0 z-10 block px-2 pt-2 pb-1">
              <Text type="supporting" weight="semibold">
                {group.label}
              </Text>
            </span>
            {group.nodes.map((node) => {
              const icon = NODE_ICONS[node.type];
              return (
                <HoverCard
                  key={node.type}
                  content={<NodeDetails definition={node} />}
                  placement="end"
                  alignment="start"
                  delay={400}
                  hasHoverIndication={false}
                  label={node.label}
                >
                  <Draggable type={node.type}>
                    <Item
                      label={node.label}
                      density="compact"
                      startContent={icon ? <IconTile icon={icon} tone={group.tone} size="sm" /> : undefined}
                      isHighlighted={node.type === first}
                      onClick={() => onAdd(node.type, search ? "search" : "click")}
                    />
                  </Draggable>
                </HoverCard>
              );
            })}
          </VStack>
        ))}
        {groups.length === 0 ? (
          <EmptyState
            isCompact
            title="No node matches"
            actions={
              <Button
                label="Clear search"
                size="sm"
                onClick={() => {
                  setQuery("");
                  setCategory(ALL);
                }}
              />
            }
          />
        ) : (
          <span className="block px-2 pt-3">
            <Text type="supporting">Click to add, or drag onto the canvas.</Text>
          </span>
        )}
      </div>
    </>
  );

  return (
    <span className="relative block h-full overflow-hidden">
      <AnimatePresence initial={false}>
        <motion.span
          key={isCollapsed ? "rail" : "list"}
          className="absolute inset-y-0 left-0 flex flex-col"
          // Each keeps its own width, less the panel's divider, so nothing reflows while it moves.
          style={{ width: (isCollapsed ? LIBRARY_RAIL_WIDTH : LIBRARY_WIDTH) - 1 }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: PANEL_FADE_SECONDS }}
        >
          {isCollapsed ? <LibraryRail nodes={all} onAdd={onAdd} onExpand={() => onCollapsedChange(false)} /> : list}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
