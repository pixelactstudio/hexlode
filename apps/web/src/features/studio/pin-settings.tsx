import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { ToggleButton } from "@astryxdesign/core/ToggleButton";
import { Pin } from "lucide-react";
import { useState } from "react";

import type { NodeRegistry } from "@hexlode/core/engine";
import { MAX_PIN_LABEL_LENGTH, MAX_PINNED_SETTINGS, type PipelineNode, type PipelineTool } from "@hexlode/format";

import { findPin, pinnableSettings } from "#/features/pipeline-tools/pins";
import type { StudioStore } from "#/features/studio/studio-store";
import { track } from "#/features/usage/usage";

/** What a pinned setting is called on the tool page. Kept while typing, saved on Enter or leaving. */
function PinLabel({
  label,
  fallback,
  onCommit,
  isDisabled,
}: {
  label: string;
  fallback: string;
  onCommit: (label: string) => void;
  isDisabled: boolean;
}) {
  const [draft, setDraft] = useState(label);
  const [saved, setSaved] = useState(label);
  if (label !== saved) {
    setSaved(label);
    setDraft(label);
  }
  const commit = () => {
    if (draft.trim() !== label) onCommit(draft);
  };
  return (
    <TextInput
      label="Label on the tool"
      size="sm"
      value={draft}
      placeholder={fallback}
      onChange={(value) => setDraft(value.slice(0, MAX_PIN_LABEL_LENGTH))}
      onEnter={commit}
      onBlur={commit}
      isDisabled={isDisabled}
    />
  );
}

/**
 * The settings of a node that its tool can show, each with a pin beside its name. A pinned
 * setting can carry its own label for the tool page.
 */
export function PinSettings({
  store,
  registry,
  node,
  tool,
  isDisabled,
}: {
  store: StudioStore;
  registry: NodeRegistry;
  node: PipelineNode;
  tool: PipelineTool | undefined;
  isDisabled: boolean;
}) {
  const fields = pinnableSettings(registry, node);
  if (fields.length === 0) return null;
  const full = (tool?.pinned.length ?? 0) >= MAX_PINNED_SETTINGS;
  return (
    <VStack gap={3}>
      <Text type="supporting">Pinned settings show on the tool page.</Text>
      {fields.map((field) => {
        const pin = findPin(tool, node.id, field.key);
        const pinned = pin !== undefined;
        return (
          <VStack key={field.key} gap={2}>
            <HStack gap={2} vAlign="center" hAlign="between">
              <Text type="body" maxLines={1}>
                {field.label}
              </Text>
              <ToggleButton
                label={pinned ? `Unpin ${field.label}` : `Pin ${field.label}`}
                tooltip={
                  pinned
                    ? "Unpin from the tool"
                    : full
                      ? `A tool pins up to ${MAX_PINNED_SETTINGS} settings`
                      : "Pin to the tool"
                }
                icon={<Pin size={16} />}
                isIconOnly
                size="sm"
                isPressed={pinned}
                isDisabled={isDisabled || (!pinned && full)}
                onPressedChange={() => {
                  const now = store.togglePin(node.id, field.key);
                  if (now !== pinned) track("tool_pin", { action: now ? "pin" : "unpin", nodeType: node.type });
                }}
              />
            </HStack>
            {pin ? (
              <PinLabel
                label={pin.label ?? ""}
                fallback={field.label}
                onCommit={(label) => store.labelPin(node.id, field.key, label)}
                isDisabled={isDisabled}
              />
            ) : null}
          </VStack>
        );
      })}
    </VStack>
  );
}
