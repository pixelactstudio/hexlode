/**
 * The element's styles. Pages restyle it through these custom properties on the element and its
 * parts (`::part(zone)`, `button`, `hint`, `list`, `file`, `status`, `error`).
 */
export const STYLES = `
:host {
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
  display: block;
  font-family: var(--hexlode-drop-font);
  color: var(--hexlode-drop-foreground);
}

@media (prefers-color-scheme: dark) {
  :host {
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

:host([hidden]) {
  display: none;
}

.zone {
  position: relative;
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

.zone[data-dragging] {
  border-color: var(--hexlode-drop-accent);
  background: var(--hexlode-drop-active-background);
}

.zone[data-disabled] {
  opacity: 0.6;
}

.button {
  font: inherit;
  font-weight: 600;
  padding: 10px 18px;
  border: none;
  border-radius: calc(var(--hexlode-drop-radius) - 4px);
  background: var(--hexlode-drop-accent);
  color: var(--hexlode-drop-accent-foreground);
  cursor: pointer;
}

.button:disabled {
  cursor: not-allowed;
}

.button:focus-visible {
  outline: 3px solid var(--hexlode-drop-focus);
  outline-offset: 2px;
}

.hint,
.status {
  margin: 0;
  font-size: 0.875em;
  color: var(--hexlode-drop-muted);
}

.error {
  margin: 0;
  font-size: 0.875em;
  color: var(--hexlode-drop-error);
}

.error:empty,
.status:empty,
.list:empty {
  display: none;
}

.list {
  margin: 0;
  padding: 0;
  list-style: none;
  width: 100%;
  font-size: 0.875em;
}

.file {
  display: flex;
  justify-content: space-between;
  gap: var(--hexlode-drop-gap);
  padding: 4px 0;
  overflow-wrap: anywhere;
}

.file-size {
  color: var(--hexlode-drop-muted);
  white-space: nowrap;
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

@media (prefers-reduced-motion: reduce) {
  .zone {
    transition: none;
  }
}
`;
