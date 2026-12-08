import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { IconButton } from "@astryxdesign/core/IconButton";
import { List, ListItem } from "@astryxdesign/core/List";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { X } from "lucide-react";
import { useState } from "react";

import type { NodeRegistry } from "@hexlode/core/engine";
import {
  MAX_TOOL_DESCRIPTION_LENGTH,
  MAX_TOOL_TITLE_LENGTH,
  type Pipeline,
  type PipelineTool,
} from "@hexlode/format";

import { pinField, titleFrom } from "#/features/pipeline-tools/pins";

/**
 * The pipeline as a tool: its title, a description and the settings it pins. Save keeps the
 * title and description as one undo step; Share as a tool also copies a link that opens the tool.
 */
export function ToolDialog({
  isOpen,
  onOpenChange,
  name,
  pipeline,
  tool,
  registry,
  onSave,
  onShare,
  onUnpin,
  onRemove,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  /** The pipeline's name, the title of a tool that has none yet. */
  name: string;
  pipeline: Pipeline;
  tool: PipelineTool | undefined;
  registry: NodeRegistry;
  onSave: (changes: { title: string; description: string }) => void;
  onShare: (changes: { title: string; description: string }) => void;
  onUnpin: (node: string, setting: string) => void;
  onRemove: () => void;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  // The fields start from the tool each time the dialog opens; unpinning while open keeps edits.
  const [wasOpen, setWasOpen] = useState(false);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setTitle(tool?.title ?? titleFrom(name));
      setDescription(tool?.description ?? "");
    }
  }
  const changes = { title: title.trim() ? title : titleFrom(name), description };
  const pins = (tool?.pinned ?? []).flatMap((pin) => {
    const node = pipeline.nodes.find((candidate) => candidate.id === pin.node);
    const field = node ? pinField(registry, node, pin.setting) : null;
    if (!node || !field) return [];
    const nodeLabel = registry.get(node.type)?.label ?? node.type;
    return [{ pin, label: pin.label ?? field.label, nodeLabel }];
  });
  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} purpose="form" width={520}>
      <DialogHeader title="Tool page" onOpenChange={onOpenChange} />
      <VStack gap={4} padding={4}>
        <TextInput
          label="Title"
          value={title}
          placeholder={titleFrom(name)}
          onChange={(value) => setTitle(value.slice(0, MAX_TOOL_TITLE_LENGTH))}
          hasAutoFocus
        />
        <TextArea
          label="Description"
          isOptional
          rows={3}
          value={description}
          maxLength={MAX_TOOL_DESCRIPTION_LENGTH}
          onChange={(value) => setDescription(value.slice(0, MAX_TOOL_DESCRIPTION_LENGTH))}
        />
        <VStack gap={2}>
          <Text type="label">Pinned settings</Text>
          {pins.length > 0 ? (
            <List density="compact" hasDividers>
              {pins.map(({ pin, label, nodeLabel }) => (
                <ListItem
                  key={`${pin.node}\u0000${pin.setting}`}
                  label={label}
                  description={nodeLabel}
                  endContent={
                    <IconButton
                      label={`Unpin ${label}`}
                      tooltip="Unpin"
                      icon={<X size={16} />}
                      size="sm"
                      variant="ghost"
                      onClick={() => onUnpin(pin.node, pin.setting)}
                    />
                  }
                />
              ))}
            </List>
          ) : (
            <Text type="supporting">None yet. Pin settings in a node’s inspector.</Text>
          )}
        </VStack>
        <HStack gap={2} hAlign="between" wrap="wrap">
          {tool ? <Button label="Remove tool" variant="ghost" onClick={onRemove} /> : <span />}
          <HStack gap={2}>
            <Button label="Save" onClick={() => onSave(changes)} />
            <Button label="Share as a tool" variant="primary" onClick={() => onShare(changes)} />
          </HStack>
        </HStack>
      </VStack>
    </Dialog>
  );
}
