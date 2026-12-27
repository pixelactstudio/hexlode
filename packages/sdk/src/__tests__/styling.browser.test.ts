/** What a page's CSS can reach and change in `<hexlode-drop>`. Every test reads computed styles. */
import { afterEach, describe, expect, it } from "vite-plus/test";

import { fixtureBytes } from "@hexlode/core/testing";

import { PROCESSING_EVENT } from "#/constants";
import "#/index";

import web from "./web.hexlode.json";

/** The test pipeline with a tool that pins one setting of each kind of control. */
const PINNED = {
  ...web,
  tool: {
    title: "Web photos",
    pinned: [
      { node: "resize", setting: "mode" },
      { node: "resize", setting: "width" },
      { node: "resize", setting: "allowUpscale" },
    ],
  },
};

const styles: HTMLStyleElement[] = [];

function pageStyle(css: string) {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  styles.push(style);
}

function mount(html = "", pipeline: typeof web = web) {
  const host = document.createElement("div");
  host.innerHTML = `<hexlode-drop name="photos">${html}</hexlode-drop>`;
  const drop = host.querySelector("hexlode-drop");
  if (!drop) throw new Error("No element.");
  drop.pipeline = pipeline;
  document.body.append(host);
  return drop;
}

type Drop = ReturnType<typeof mount>;

function part(drop: Drop, name: string) {
  const found = drop.shadowRoot?.querySelector<HTMLElement>(`[part~="${name}"]`);
  if (!found) throw new Error(`No part ${name}.`);
  return found;
}

const style = (drop: Drop, name: string) => getComputedStyle(part(drop, name));

async function photo() {
  return new File([await fixtureBytes("photo.jpg")], "photo.jpg", { type: "image/jpeg" });
}

/** How the two ways of reading a state show: by part name on the zone, by custom state on the button. */
const marked = (drop: Drop) => [style(drop, "zone").outlineStyle, style(drop, "button").textDecorationLine];

const slot = (drop: Drop, name: string) => {
  const found = drop.shadowRoot?.querySelector<HTMLSlotElement>(`slot[name="${name}"]`);
  if (!found) throw new Error(`No slot ${name}.`);
  return found;
};

afterEach(() => {
  document.body.replaceChildren();
  for (const added of styles.splice(0)) added.remove();
});

describe("parts", () => {
  it("lets a page style every visible element", async () => {
    const names = [
      "zone",
      "button",
      "hint",
      "settings",
      "setting",
      "setting-label",
      "setting-input",
      "setting-select",
      "setting-checkbox",
      "progress",
      "list",
      "file",
      "thumbnail",
      "file-name",
      "file-detail",
      "file-size",
      "file-saved",
      "status",
    ];
    // An outline is not inherited, so each part has to be reached itself.
    pageStyle(names.map((name) => `hexlode-drop::part(${name}) { outline: 1px dotted red; }`).join("\n"));
    const drop = mount("", PINNED);
    await drop.process([await photo()]);
    for (const name of names) expect(style(drop, name).outlineStyle, name).toBe("dotted");
  });
});

describe("states", () => {
  const STATES = ["dragging", "processing", "disabled", "invalid", "has-files"];

  /** Marks the zone through the part name and the button through the custom state. */
  function watch() {
    pageStyle(
      STATES.map(
        (state) => `hexlode-drop::part(zone ${state}) { outline: 1px dotted red; }
hexlode-drop:state(${state})::part(button) { text-decoration-line: underline; }`,
      ).join("\n"),
    );
  }

  const ON = ["dotted", "underline"];
  const OFF = ["none", "none"];

  it("shows processing while images are processed, then that it has files", async () => {
    watch();
    const drop = mount();
    expect(marked(drop)).toEqual(OFF);
    let during: string[] = [];
    drop.addEventListener(PROCESSING_EVENT, () => (during = marked(drop)), { once: true });
    await drop.process([await photo()]);
    expect(during).toEqual(ON);
    expect(marked(drop)).toEqual(ON);
    drop.clear();
    expect(marked(drop)).toEqual(OFF);
  });

  it("shows files being dragged over it", () => {
    watch();
    const drop = mount();
    const drag = { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() };
    part(drop, "zone").dispatchEvent(new DragEvent("dragenter", drag));
    expect(marked(drop)).toEqual(ON);
    part(drop, "zone").dispatchEvent(new DragEvent("dragleave", drag));
    expect(marked(drop)).toEqual(OFF);
  });

  it("shows that it is disabled", () => {
    watch();
    const drop = mount();
    drop.disabled = true;
    expect(marked(drop)).toEqual(ON);
  });

  it("shows that a drop was refused", async () => {
    watch();
    const drop = mount();
    await drop.process([new File(["text"], "notes.txt", { type: "text/plain" })]).catch(() => undefined);
    expect(marked(drop)).toEqual(ON);
    expect(style(drop, "error").display).not.toBe("none");
  });
});

describe("page styles", () => {
  it("beat the element's own, from a plain rule and from a cascade layer", () => {
    pageStyle(`hexlode-drop { display: flex; color: rgb(1, 2, 3); }
@layer utilities { hexlode-drop::part(button) { background-color: rgb(4, 5, 6); } }`);
    const drop = mount();
    expect(getComputedStyle(drop).display).toBe("flex");
    expect(getComputedStyle(drop).color).toBe("rgb(1, 2, 3)");
    expect(style(drop, "button").backgroundColor).toBe("rgb(4, 5, 6)");
  });

  it("can set the custom properties of the default look", () => {
    pageStyle("hexlode-drop { --hexlode-drop-accent: rgb(1, 2, 3); }");
    const drop = mount();
    expect(style(drop, "zone").borderTopStyle).toBe("dashed");
    expect(style(drop, "settings").display).toBe("none");
    expect(style(drop, "button").backgroundColor).toBe("rgb(1, 2, 3)");
  });

  it("start from nothing with unstyled, keeping what the element needs to work", () => {
    pageStyle("hexlode-drop { --hexlode-drop-accent: rgb(1, 2, 3); }");
    const drop = mount();
    drop.setAttribute("unstyled", "");
    expect(getComputedStyle(drop).display).toBe("block");
    expect(style(drop, "zone").borderTopStyle).toBe("none");
    expect(style(drop, "zone").paddingTop).toBe("0px");
    expect(style(drop, "button").backgroundColor).not.toBe("rgb(1, 2, 3)");
    expect(style(drop, "settings").display).toBe("none");
    expect(style(drop, "input").position).toBe("absolute");
    expect(style(drop, "input").width).toBe("1px");
  });
});

describe("slots", () => {
  it("show the element's own text when the page gives none", () => {
    const drop = mount();
    drop.label = "Pick photos";
    expect(slot(drop, "label").assignedNodes()).toEqual([]);
    expect(part(drop, "button").textContent).toBe("Pick photos");
    expect(part(drop, "hint").textContent).toContain("processed on this device");
  });

  it("show what the page slots in instead, and no other child", () => {
    const drop = mount(
      '<span slot="label">Choisir</span><span slot="hint">Ou déposez</span><em slot="extra">5 photos</em><em>stray</em>',
    );
    const [label, hint, extra, stray] = drop.querySelectorAll<HTMLElement>("span, em");
    expect(slot(drop, "label").assignedElements()).toEqual([label]);
    expect(slot(drop, "hint").assignedElements()).toEqual([hint]);
    expect(slot(drop, "extra").assignedElements()).toEqual([extra]);
    expect(extra?.getClientRects()).toHaveLength(1);
    expect(stray?.getClientRects()).toHaveLength(0);
  });
});
