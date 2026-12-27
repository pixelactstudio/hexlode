/**
 * The element's styles, in two parts. What it needs to work applies always; how it looks applies
 * only without the `unstyled` attribute. Any page rule beats both, whatever its specificity, since a
 * page's styles win over a shadow tree's: `hexlode-drop { … }`, `::part(…)` and utility classes on
 * the element need no `!important`.
 */
const FUNCTIONAL = `
:host {
  display: block;
}

:host([hidden]),
.settings[hidden],
.progress[hidden],
.thumbnail[hidden] {
  display: none;
}

.zone {
  position: relative;
}

.error:empty,
.status:empty,
.list:empty,
.file-detail:empty,
.file-saved:empty {
  display: none;
}

.input {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  border: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
`;

const LOOK = `
:host(:not([unstyled])) {
  --hexlode-drop-background: #ffffff;
  --hexlode-drop-foreground: #18181b;
  --hexlode-drop-muted: #52525b;
  --hexlode-drop-border: #a1a1aa;
  --hexlode-drop-accent: #2563eb;
  --hexlode-drop-accent-foreground: #ffffff;
  --hexlode-drop-active-background: #eff6ff;
  --hexlode-drop-error: #b91c1c;
  --hexlode-drop-focus: #2563eb;
  --hexlode-drop-radius: 12px;
  --hexlode-drop-padding: 24px;
  --hexlode-drop-gap: 12px;
  --hexlode-drop-font: system-ui, -apple-system, "Segoe UI", sans-serif;
  font-family: var(--hexlode-drop-font);
  color: var(--hexlode-drop-foreground);
}

@media (prefers-color-scheme: dark) {
  :host(:not([unstyled])) {
    --hexlode-drop-background: #18181b;
    --hexlode-drop-foreground: #fafafa;
    --hexlode-drop-muted: #a1a1aa;
    --hexlode-drop-border: #52525b;
    --hexlode-drop-accent: #60a5fa;
    --hexlode-drop-accent-foreground: #0a0a0a;
    --hexlode-drop-active-background: #172554;
    --hexlode-drop-error: #f87171;
    --hexlode-drop-focus: #93c5fd;
  }
}

:host(:not([unstyled])) .zone {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--hexlode-drop-gap);
  padding: var(--hexlode-drop-padding);
  border: 2px dashed var(--hexlode-drop-border);
  border-radius: var(--hexlode-drop-radius);
  background: var(--hexlode-drop-background);
  text-align: center;
  transition: border-color 120ms ease, background-color 120ms ease;
}

:host(:not([unstyled])) .zone[data-dragging] {
  border-color: var(--hexlode-drop-accent);
  background: var(--hexlode-drop-active-background);
}

:host(:not([unstyled])) .zone[data-disabled] {
  opacity: 0.6;
}

:host(:not([unstyled])) .button {
  font: inherit;
  font-weight: 600;
  padding: 10px 18px;
  border: none;
  border-radius: calc(var(--hexlode-drop-radius) - 4px);
  background: var(--hexlode-drop-accent);
  color: var(--hexlode-drop-accent-foreground);
  cursor: pointer;
}

:host(:not([unstyled])) .button:disabled {
  cursor: not-allowed;
}

:host(:not([unstyled])) .button:focus-visible {
  outline: 3px solid var(--hexlode-drop-focus);
  outline-offset: 2px;
}

:host(:not([unstyled])) .hint,
:host(:not([unstyled])) .status {
  margin: 0;
  font-size: 0.875em;
  color: var(--hexlode-drop-muted);
}

:host(:not([unstyled])) .error {
  margin: 0;
  font-size: 0.875em;
  color: var(--hexlode-drop-error);
}

:host(:not([unstyled])) .settings:not([hidden]) {
  box-sizing: border-box;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
  gap: var(--hexlode-drop-gap);
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: none;
  font-size: 0.875em;
  text-align: start;
}

:host(:not([unstyled])) .setting {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

:host(:not([unstyled])) .setting.boolean {
  flex-direction: row-reverse;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

:host(:not([unstyled])) .setting select,
:host(:not([unstyled])) .setting input:not([type="checkbox"]) {
  box-sizing: border-box;
  width: 100%;
  min-height: 36px;
  padding: 6px 10px;
  border: 1px solid var(--hexlode-drop-border);
  border-radius: calc(var(--hexlode-drop-radius) / 2);
  background: var(--hexlode-drop-background);
  color: inherit;
  font: inherit;
}

:host(:not([unstyled])) .setting input[type="color"] {
  padding: 4px;
}

:host(:not([unstyled])) .setting select:focus-visible,
:host(:not([unstyled])) .setting input:focus-visible {
  outline: 3px solid var(--hexlode-drop-focus);
  outline-offset: 2px;
}

:host(:not([unstyled])) .progress {
  width: 100%;
  height: 6px;
  accent-color: var(--hexlode-drop-accent);
}

:host(:not([unstyled])) .list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
  width: 100%;
  font-size: 0.875em;
  text-align: start;
}

:host(:not([unstyled])) .file {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  grid-template-areas: "thumbnail name size" "thumbnail detail saved";
  column-gap: var(--hexlode-drop-gap);
  align-items: center;
  padding: 8px 0;
  overflow-wrap: anywhere;
}

:host(:not([unstyled])) .file + .file {
  border-top: 1px solid color-mix(in srgb, var(--hexlode-drop-border) 40%, transparent);
}

:host(:not([unstyled])) .thumbnail {
  grid-area: thumbnail;
  width: 44px;
  height: 44px;
  border-radius: calc(var(--hexlode-drop-radius) / 2);
}

:host(:not([unstyled])) .file-name {
  grid-area: name;
  font-weight: 600;
}

:host(:not([unstyled])) .file-size {
  grid-area: size;
  text-align: end;
  white-space: nowrap;
}

:host(:not([unstyled])) .file-detail {
  grid-area: detail;
  color: var(--hexlode-drop-muted);
}

:host(:not([unstyled])) .file-saved {
  grid-area: saved;
  color: var(--hexlode-drop-muted);
  text-align: end;
  white-space: nowrap;
}

@media (prefers-reduced-motion: reduce) {
  :host(:not([unstyled])) .zone {
    transition: none;
  }
}
`;

export const STYLES = `${FUNCTIONAL}${LOOK}`;
