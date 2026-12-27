import { DOC_ICONS, type DocIconName } from "#/features/docs/doc-icons";

/** An icon for a card in the docs. */
export function DocIcon({ name }: { name: DocIconName }) {
  const Icon = DOC_ICONS[name];
  return <Icon className="size-4" />;
}
