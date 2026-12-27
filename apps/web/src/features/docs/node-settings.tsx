import { settingRows } from "#/features/docs/setting-rows";

/** What a node's settings take and default to, from the catalogue every engine reads. */
export function NodeSettings({ type }: { type: string }) {
  const rows = settingRows(type);
  if (rows.length === 0) return <p>It has no settings.</p>;
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- A wide table scrolls, by keyboard too.
    <div className="prose-no-margin relative my-6 overflow-auto" tabIndex={0}>
      <table>
        <thead>
          <tr>
            <th>Setting</th>
            <th>Takes</th>
            <th>Default</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ name, values, fallback }) => (
            <tr key={name}>
              <td>
                <code>{name}</code>
              </td>
              <td>{values}</td>
              <td>
                <code>{fallback}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
