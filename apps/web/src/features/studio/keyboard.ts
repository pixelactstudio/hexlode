/** Whether a key press or clipboard event belongs to a field or an open dialog, not the canvas. */
export function isForSomethingElse(event: Event) {
  const target = event.target as HTMLElement | null;
  if (target?.closest?.("input, textarea, select, [contenteditable=true], dialog")) return true;
  return document.querySelector("dialog[open]") !== null;
}
