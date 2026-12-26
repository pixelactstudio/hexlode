/** The controls a tool's pinned settings show as in the element: plain form fields, labelled. */
import type { SettingField, ToolField } from "@hexlode/format";

import { element } from "#/dom";

type Control = HTMLInputElement | HTMLSelectElement;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function createControl(field: SettingField, value: unknown): Control {
  switch (field.kind) {
    case "boolean": {
      const input = element("input", { type: "checkbox" });
      input.checked = value === true;
      return input;
    }
    case "choice": {
      const select = element("select", {});
      for (const option of field.options) select.add(new Option(option.label, option.value));
      select.value = String(value);
      return select;
    }
    case "number": {
      const input = element("input", { type: "number", required: "", step: field.integer ? "1" : "any" });
      if (field.min !== undefined) input.min = String(field.min);
      if (field.max !== undefined) input.max = String(field.max);
      input.value = String(value);
      return input;
    }
    case "colour": {
      const input = element("input", { type: "color" });
      // A colour field has no opacity, so a colour with one shows without it.
      input.value = String(value).slice(0, 7);
      return input;
    }
    case "text": {
      const input = element("input", { type: "text" });
      if (field.maxLength !== undefined) input.maxLength = field.maxLength;
      input.value = typeof value === "string" ? value : "";
      return input;
    }
  }
}

function read(field: SettingField, control: Control): unknown {
  if (field.kind === "boolean") return (control as HTMLInputElement).checked;
  return field.kind === "number" ? Number(control.value) : control.value;
}

function settingControl(field: SettingField, label: string, value: unknown, onChange: (value: unknown) => void) {
  const control = createControl(field, value);
  control.addEventListener("change", () => {
    if (control.reportValidity()) onChange(read(field, control));
  });
  const kind = field.kind === "boolean" ? "checkbox" : field.kind === "choice" ? "select" : "input";
  control.setAttribute("part", `setting-${kind}`);
  const text = element("span", { part: "setting-label" });
  text.textContent = label;
  return element("label", { class: `setting ${field.kind}`, part: "setting" }, text, control);
}

/** One pinned setting: a labelled field, or a labelled group of them such as Convert's JPEG options. */
export function pinnedControls(
  { field, label, value }: ToolField,
  onChange: (value: unknown, child?: string) => void,
): HTMLElement[] {
  if (field.kind !== "group") return [settingControl(field, label, value, (next) => onChange(next))];
  const values = isRecord(value) ? value : {};
  return field.fields.map((child) =>
    settingControl(child, `${label}: ${child.label}`, values[child.key], (next) => onChange(next, child.key)),
  );
}
