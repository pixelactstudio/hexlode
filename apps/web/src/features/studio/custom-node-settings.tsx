import { Banner } from "@astryxdesign/core/Banner";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Selector } from "@astryxdesign/core/Selector";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { Slider } from "@astryxdesign/core/Slider";
import { VStack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";

import type { CustomNodeManifest } from "@hexlode/format";

import { choiceValue, type CustomNodeField, customNodeFields, customNodeValues } from "#/features/custom-nodes/fields";
import { shortHash } from "#/features/custom-nodes/registry";
import type { Settings } from "#/features/studio/settings-fields";

/** Digits after the point a slider shows for its step, such as 2 for 0.01. */
function decimalsOf(step: number) {
  return step >= 1 ? 0 : Math.min(6, Math.ceil(-Math.log10(step)));
}

function CustomField({
  field,
  value,
  onChange,
  isDisabled,
}: {
  field: CustomNodeField;
  value: unknown;
  onChange: (value: unknown) => void;
  isDisabled: boolean;
}) {
  const { label, description } = field;
  switch (field.kind) {
    case "switch":
      return (
        <Switch
          label={label}
          description={description}
          value={value === true}
          onChange={(next) => onChange(next)}
          isDisabled={isDisabled}
        />
      );
    case "choice":
      return (
        <Selector
          label={label}
          description={description}
          value={value === undefined ? undefined : String(value)}
          options={field.options}
          onChange={(next) => onChange(choiceValue(field, next))}
          isDisabled={isDisabled}
        />
      );
    case "text":
      return (
        <TextInput
          label={label}
          description={description}
          value={typeof value === "string" ? value : ""}
          onChange={(next) => onChange(next.slice(0, field.maxLength))}
          isDisabled={isDisabled}
        />
      );
    case "slider": {
      const decimals = decimalsOf(field.step);
      return (
        <Slider
          label={label}
          description={description}
          min={field.min}
          max={field.max}
          step={field.step}
          value={typeof value === "number" ? value : field.min}
          valueDisplay="text"
          formatValue={(next: number) => next.toFixed(decimals)}
          onChange={(next: number) => onChange(Number(next.toFixed(decimals)))}
          isDisabled={isDisabled}
        />
      );
    }
    case "number":
      return (
        <NumberInput
          label={label}
          description={description}
          min={field.min}
          max={field.max}
          isIntegerOnly={field.integer}
          width={160}
          value={typeof value === "number" ? value : null}
          onChange={(next) => onChange(next)}
          isDisabled={isDisabled}
        />
      );
  }
}

/**
 * A custom node's settings, drawn from its module's manifest, and which module it is. Before the
 * module loads it shows a placeholder; when it cannot load, why.
 */
export function CustomNodeSettings({
  sha256,
  manifest,
  error,
  settings,
  onChange,
  isDisabled,
}: {
  sha256: string;
  /** The module's manifest, once it is loaded. */
  manifest: CustomNodeManifest | undefined;
  /** Why the module could not be loaded. */
  error: string | undefined;
  settings: Settings;
  onChange: (changes: Settings) => void;
  isDisabled: boolean;
}) {
  if (!manifest) {
    if (error) return <Banner status="error" title="This custom node could not be loaded" description={error} />;
    return (
      <VStack gap={2}>
        <Skeleton width="60%" height={14} />
        <Skeleton width="80%" height={32} index={1} />
        <Text type="supporting">{`Loading module ${shortHash(sha256)}…`}</Text>
      </VStack>
    );
  }
  const fields = customNodeFields(manifest.settings);
  const values = customNodeValues(manifest.settings, settings);
  return (
    <VStack gap={4}>
      <Text type="supporting" hasTabularNumbers>
        {`${manifest.name} ${manifest.version} · ${shortHash(sha256)}`}
      </Text>
      {fields.length === 0 ? <Text type="supporting">This node has no settings.</Text> : null}
      {fields.map((field) => (
        <CustomField
          key={field.key}
          field={field}
          value={values[field.key]}
          onChange={(value) => onChange({ [field.key]: value })}
          isDisabled={isDisabled}
        />
      ))}
    </VStack>
  );
}
