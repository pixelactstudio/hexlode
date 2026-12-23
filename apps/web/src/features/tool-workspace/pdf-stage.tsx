import type { PageLayout } from "#/features/tool-workspace/pdf-page";

const share = (part: number, whole: number) => `${(part / whole) * 100}%`;

/** One page of the PDF with the image on it, as large as the stage allows. */
export function PdfStage({ url, name, page, label }: { url?: string; name: string; page: PageLayout; label: string }) {
  const { box } = page;
  const ratio = page.width / page.height;
  return (
    <div className="bg-muted min-h-0 flex-1 p-4 sm:p-6">
      <div className="[container-type:size] flex h-full w-full items-center justify-center">
        <figure
          aria-label={label}
          className="bg-on-dark relative m-0 shadow-md"
          style={{ width: `min(100cqw, ${100 * ratio}cqh)`, aspectRatio: ratio }}
        >
          {url ? (
            <img
              src={url}
              alt={name}
              draggable={false}
              className="absolute block"
              style={{
                left: share(box.x, page.width),
                top: share(box.y, page.height),
                width: share(box.width, page.width),
                height: share(box.height, page.height),
              }}
            />
          ) : null}
        </figure>
      </div>
    </div>
  );
}
