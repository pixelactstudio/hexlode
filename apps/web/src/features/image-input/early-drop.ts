/**
 * Runs in `<head>`, so files dropped before the page's scripts have loaded are not opened by the
 * browser, which would leave the site. It puts them in the page's file input, if it has one, for
 * the page to take once ready (`FileDrop`). Once `data-hydrated` shows, the app handles drops and
 * this does nothing. It must stay self-contained: it is inlined as text.
 */
export const EARLY_DROP_SCRIPT = `(function () {
  function keep(event) {
    if (document.querySelector("[data-hydrated]") || event.dataTransfer.types.indexOf("Files") === -1) return;
    event.preventDefault();
    var input = event.type === "drop" && document.querySelector('input[type="file"]:not([hidden])');
    if (input) input.files = event.dataTransfer.files;
  }
  addEventListener("dragover", keep);
  addEventListener("drop", keep);
})();`;
