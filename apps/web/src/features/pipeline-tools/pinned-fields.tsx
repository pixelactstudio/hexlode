import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Selector } from "@astryxdesign/core/Selector";
import { Slider } from "@astryxdesign/core/Slider";
import { VStack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";

import type { PinnedSetting } from "@hexlode/format";

import type { SettingField, ToolField } from "#/features/pipeline-tools/pins";
import { ColourField } from "#/features/studio/settings-fields";

/** A range this short reads best as a slider; longer ones, such as pixel sizes, as a number. */
const SLIDER_RANGE = 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One value's control, labelled. */
function Field({
  field,
  label,
  value,
  onChange,
  isDisabled,
}: {
  field: SettingField;
  label: string;
  value: unknown;
  onChange: (value: unknown) => void;
  isDisabled: boolean;
}) {
  switch (field.kind) {
    case "boolean":
      return <Switch label={label} value={value === true} onChange={onChange} isDisabled={isDisabled} />;
    case "number":
      return field.min !== undefined && field.max !== undefined && field.max - field.min <= SLIDER_RANGE ? (
        <Slider
          label={label}
          min={field.min}
          max={field.max}
          step={field.integer ? 1 : undefined}
          value={Number(value)}
          valueDisplay="text"
          onChange={(next: number) => onChange(next)}
          isDisabled={isDisabled}
        />
      ) : (
        <NumberInput
          label={label}
          min={field.min}
          max={field.max}
          isIntegerOnly={field.integer}
          width={160}
          value={Number(value)}
          onChange={(next) => onChange(next)}
          isDisabled={isDisabled}
        />
      );
    case "choice":
      return (
        <Selector
          label={label}
          value={String(value)}
          options={field.options}
          onChange={(next) => onChange(next)}
          isDisabled={isDisabled}
        />
      );
    case "colour":
      return <ColourField label={label} value={String(value)} onChange={onChange} isDisabled={isDisabled} />;
    case "text":
      return (
        <TextInput
          label={label}
          value={typeof value === "string" ? value : ""}
          onChange={(next) => onChange(field.maxLength === undefined ? next : next.slice(0, field.maxLength))}
          isDisabled={isDisabled}
        />
      );
    default:
      return null;
  }
}

/**
 * The pinned settings of a tool, each under the label the tool gives it. `onChange` names the
 * pin, the new value and, inside a group, the value's key.
 */
export function PinnedFields({
  fields,
  onChange,
  isDisabled,
}: {
  fields: ToolField[];
  onChange: (pin: PinnedSetting, value: unknown, child?: string) => void;
  isDisabled: boolean;
}) {
  return (
    <VStack gap={4}>
      {fields.map(({ pin, field, label, value }) => {
        const key = `${pin.node}\u0000${pin.setting}`;
        if (field.kind !== "group") {
          return (
            <Field
              key={key}
              field={field}
              label={label}
              value={value}
              onChange={(next) => onChange(pin, next)}
              isDisabled={isDisabled}
            />
          );
        }
        const values = isRecord(value) ? value : {};
        return (
          <VStack key={key} gap={3}>
            <Text type="label" weight="semibold">
              {label}
            </Text>
            {field.fields.map((child) => (
              <Field
                key={child.key}
                field={child}
                label={child.label}
                value={values[child.key]}
                onChange={(next) => onChange(pin, next, child.key)}
                isDisabled={isDisabled}
              />
            ))}
          </VStack>
        );
      })}
    </VStack>
  );
}
