import { config } from "../../package.json";
import { getString } from "../utils/locale";
import { htmlElement } from "./windowDom";

/** The signs of Windows in its own font of signs. */
const SIGNS = {
  minimize: "\ue921",
  maximize: "\ue922",
  restore: "\ue923",
  close: "\ue8bb",
} as const;
type Act = keyof typeof SIGNS;

/**
 * On Windows the main window and Choose papers draw their own title bar.
 * Elsewhere the system's stays. Dragging, a double click and the menu of
 * the window come from `-moz-window-dragging`.
 */
export function buildWindowTitleBar(window: Window, title: string): void {
  const { document } = window;
  const bar = document.getElementById("citation-center-title-bar")!;
  if (!document.documentElement!.hasAttribute("customtitlebar")) return;
  const icon = htmlElement(document, "img");
  icon.className = "cc-title-icon";
  icon.alt = "";
  const images = `chrome://${config.addonRef}/content/icons/`;
  icon.srcset = `${images}favicon@0.5x.png 1x, ${images}favicon.png 2x`;
  const name = htmlElement(document, "span", title);
  name.className = "cc-title-name";
  bar.append(icon, name);
  // Gecko marks the state of the window on the root only for a window that
  // keeps it there, so the button asks the window itself.
  const size = (): Act =>
    window.windowState === window.STATE_MAXIMIZED ? "restore" : "maximize";
  const add = (name: string, act: () => Act) => {
    const button = htmlElement(document, "button");
    button.className = "cc-title-button";
    button.dataset.windowAct = name;
    // The keys and the menu of the system do the same; the order of the Tab key
    // begins in the content, as under a title bar of the system.
    button.tabIndex = -1;
    // A press does not take the focus from the content.
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => window[act()]());
    const draw = () => {
      button.textContent = SIGNS[act()];
      button.title = getString(`citation-center-window-${act()}`);
      button.setAttribute("aria-label", button.title);
    };
    draw();
    bar.append(button);
    return draw;
  };
  add("minimize", () => "minimize");
  window.addEventListener("sizemodechange", add("size", size));
  add("close", () => "close");
}
