/** Where the script below keeps a dropped folder, on `window`, until the page can read it. */
export const EARLY_FOLDER_DROP = "hexlodeFolderDrop";

/**
 * Runs in `<head>`, so files dropped before the page's scripts have loaded are not opened by the
 * browser, which would leave the site. It puts them in the page's file input, if it has one, for
 * the page to take once ready (`FileDrop`). A file input cannot hold a folder, so when a folder is
 * among them their entries are kept for the page instead. Once `data-hydrated` shows, the app
 * handles drops and this does nothing. It must stay self-contained: it is inlined as text.
 */
export const EARLY_DROP_SCRIPT = `(function () {
  function keep(event) {
    if (document.querySelector("[data-hydrated]") || event.dataTransfer.types.indexOf("Files") === -1) return;
    event.preventDefault();
    var input = event.type === "drop" && document.querySelector('input[type="file"]:not([hidden])');
    if (!input) return;
    var entries = Array.prototype.map
      .call(event.dataTransfer.items, function (item) { return item.webkitGetAsEntry(); })
      .filter(Boolean);
    if (entries.some(function (entry) { return entry.isDirectory; })) window.${EARLY_FOLDER_DROP} = entries;
    else input.files = event.dataTransfer.files;
  }
  addEventListener("dragover", keep);
  addEventListener("drop", keep);
})();`;
