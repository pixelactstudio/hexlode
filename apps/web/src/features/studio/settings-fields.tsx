/** Fields that several node settings forms share. */
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Grid } from "@astryxdesign/core/Grid";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Switch, type SwitchProps } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { ToggleButton } from "@astryxdesign/core/ToggleButton";
import { type ReactNode, useState } from "react";

import { HEX_COLOUR } from "@hexlode/format";
import { Field, PositionGrid } from "#/features/quick-tools/settings-panels";
import { POSITIONS } from "#/features/quick-tools/tool-ui";
import type { CropToolSettings } from "#/features/quick-tools/tools";

export type Settings = Record<string, unknown>;

export interface EditorProps {
  settings: Settings;
  onChange: (changes: Settings) => void;
  isDisabled?: boolean;
}

/** Controls that belong together, under a quiet name, set apart by a line. */
export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <span className="border-border block border-t pt-4 first:border-t-0 first:pt-0">
      <VStack gap={4}>
        <Text type="supporting" weight="semibold">
          {title}
        </Text>
        {children}
      </VStack>
    </span>
  );
}

/** A switch as a row: its name on the left, the switch at the right edge. */
export function Toggle(props: Omit<SwitchProps, "labelPosition" | "labelSpacing" | "width">) {
  return <Switch {...props} labelPosition="start" labelSpacing="spread" width="100%" />;
}

/** A segmented choice with a visible label, as wide as the panel. */
export function Choice({
  label,
  value,
  options,
  onChange,
  isDisabled,
  disabledMessage,
  hint,
}: {
  label: string;
  value: unknown;
  options: { value: string; label: string; isDisabled?: boolean }[];
  onChange: (value: string) => void;
  isDisabled?: boolean;
  disabledMessage?: string;
  hint?: string;
}) {
  return (
    <Field label={label} hint={hint} isFullWidth>
      <SegmentedControl
        label={label}
        layout="fill"
        value={String(value)}
        onChange={onChange}
        isDisabled={isDisabled}
        disabledMessage={disabledMessage}
      >
        {options.map((option) => (
          <SegmentedControlItem
            key={option.value}
            value={option.value}
            label={option.label}
            isDisabled={option.isDisabled}
          />
        ))}
      </SegmentedControl>
    </Field>
  );
}

/** Several of a set, each a button that stays down while chosen. At least one stays chosen. */
export function Chips<T extends string>({
  label,
  options,
  selected,
  onChange,
  isDisabled,
  hint,
}: {
  label: string;
  options: { value: T; label: string }[];
  selected: T[];
  onChange: (selected: T[]) => void;
  isDisabled?: boolean;
  hint?: string;
}) {
  return (
    <Field label={label} hint={hint} isFullWidth>
      <Grid columns={3} gap={1}>
        {options.map((option) => (
          <ToggleButton
            key={option.value}
            label={option.label}
            size="sm"
            isPressed={selected.includes(option.value)}
            onPressedChange={(on) => {
              const next = on ? [...selected, option.value] : selected.filter((value) => value !== option.value);
              if (next.length > 0) onChange(next);
            }}
            isDisabled={isDisabled}
          />
        ))}
      </Grid>
    </Field>
  );
}

/** Options most people never change, closed until opened. */
export function MoreOptions({ children }: { children: ReactNode }) {
  return (
    <span className="border-border block border-t pt-3">
      <Collapsible
        defaultIsOpen={false}
        trigger={
          <Text type="label" color="secondary">
            More options
          </Text>
        }
      >
        <VStack gap={4} paddingBlock={3}>
          {children}
        </VStack>
      </Collapsible>
    </span>
  );
}

/**
 * A colour as a swatch that opens the system picker, beside its hex code. The code also takes
 * `#rrggbbaa` for a colour with transparency.
 */
export function ColourField({
  label,
  value,
  onChange,
  isDisabled,
  disabledMessage,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  isDisabled?: boolean;
  disabledMessage?: string;
  hint?: string;
}) {
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    setText(value);
  }
  const isValid = HEX_COLOUR.test(text);
  return (
    <Field label={label} hint={hint} isFullWidth>
      <HStack gap={2} vAlign="start">
        <input
          type="color"
          aria-label={`${label} picker`}
          value={value.slice(0, 7)}
          onChange={(event) => onChange(`${event.target.value}${value.slice(7)}`)}
          disabled={isDisabled}
          className="border-border bg-surface size-(--size-element-md) shrink-0 cursor-pointer rounded-md border p-0.5 disabled:cursor-not-allowed disabled:opacity-50"
        />
        <span className="block min-w-0 flex-1">
          <TextInput
            label={label}
            isLabelHidden
            value={text}
            onChange={(next) => {
              setText(next);
              if (HEX_COLOUR.test(next)) onChange(next.toLowerCase());
            }}
            status={isValid ? undefined : { type: "error", message: "Use a colour like #ff8800." }}
            isDisabled={isDisabled}
            disabledMessage={disabledMessage}
            width="100%"
          />
        </span>
      </HStack>
    </Field>
  );
}

/** Where something sits in the image, as a grid of nine buttons beside the name of the place. */
export function PositionField({
  label,
  value,
  onChange,
  isDisabled,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  isDisabled?: boolean;
  hint?: string;
}) {
  const position = POSITIONS.find((option) => option.value === value);
  return (
    <Field label={label} hint={hint} isFullWidth>
      <span className="border-border flex items-center gap-4 rounded-lg border p-2">
        <PositionGrid value={value as CropToolSettings["position"]} onChange={onChange} isDisabled={isDisabled} />
        <Text type="supporting">{position?.label}</Text>
      </span>
    </Field>
  );
}
