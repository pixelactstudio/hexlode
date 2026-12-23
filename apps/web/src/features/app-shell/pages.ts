/** Whether a path is the Studio, which fills the window and is the top bar's one selectable page. */
export function isStudioPath(pathname: string) {
  return pathname.replace(/\/+$/, "") === "/studio";
}
