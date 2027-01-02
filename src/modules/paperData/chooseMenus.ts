import { htmlElement } from "../windowDom";
import {
  ALWAYS_FIELDS,
  DEFAULT_RULE,
  type FieldBody,
  type ReadRule,
} from "./contract";
import { fieldName, words } from "./dataViewDom";
import { groupTick, type Tick } from "./ticks";

export type Selection = { reads: ReadRule; extract: string[] };
export function kindName(kind: string | null) {
  if (!kind) return words("unknown-paper");
  try {
    return Zotero.ItemTypes.getLocalizedString(kind) || kind;
  } catch {
    return kind;
  }
}

const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});
/** What papers usually are; the other types of Zotero stand behind the arrow. */
const USUAL_KINDS = [
  ...DEFAULT_RULE.kinds,
  "thesis",
  "patent",
  "book",
  "bookSection",
  "report",
];
/** Every list of these menus stands in the order of its names. */
const byName = <T>(list: Iterable<T>, name: (one: T) => string) =>
  [...list].sort((a, b) => collator.compare(name(a), name(b)));

function selectorLabel(
  which: "rule" | "data",
  choice: Selection,
  fields: Record<string, FieldBody>,
) {
  return which === "data"
    ? words("data", {
        count: choice.extract.length,
        total: Object.keys(fields).length,
        names: byName(
          choice.extract.map((id) => fieldName(fields, id)),
          String,
        ).join(", "),
      })
    : words("rule", {
        kinds: byName(choice.reads.kinds.map(kindName), String).join(", "),
      });
}
export function closeSelector(document: Document) {
  const popup = document.querySelector(
    "menupopup[data-paper-menu]",
  ) as XULMenuPopupElement | null;
  if (!popup || popup.state === "closed") return false;
  popup.hidePopup();
  return true;
}

/** Keep the native widget and update its checks in place, including the group headings. */
export function selectorMenu(
  anchor: HTMLElement,
  which: "rule" | "data",
  choice: Selection,
  fields: Record<string, FieldBody>,
  kinds: Iterable<string | null>,
  change: (choice: Selection) => void,
  closed?: () => void,
) {
  const document = anchor.ownerDocument!;
  const popup = document.createXULElement("menupopup") as XULMenuPopupElement;
  popup.setAttribute("data-paper-menu", which);
  document.querySelector("popupset")!.append(popup);
  let { reads, extract } = choice;
  const refresh: (() => void)[] = [];
  const commands = new Map<EventTarget, () => void>();
  /** An entry with an arrow, and the menu that it opens. */
  function branch(label: string) {
    const entry = document.createXULElement("menu");
    entry.setAttribute("label", label);
    const sub = document.createXULElement("menupopup");
    entry.append(sub);
    popup.append(entry);
    return sub;
  }
  function check(
    parent: Element,
    label: string,
    state: () => Tick,
    run: (on: boolean) => void,
    disabled = () => false,
  ) {
    const item = document.createXULElement("menuitem");
    item.setAttribute("type", "checkbox");
    item.setAttribute("autocheck", "false");
    item.setAttribute("closemenu", "none");
    item.setAttribute("label", label);
    refresh.push(() => {
      const tick = state();
      item.setAttribute("aria-checked", tick);
      if (tick === "true") item.setAttribute("checked", "true");
      else item.removeAttribute("checked");
      if (disabled()) item.setAttribute("disabled", "true");
      else item.removeAttribute("disabled");
    });
    commands.set(item, () => {
      if (disabled()) return;
      run(state() !== "true");
      for (const update of refresh) update();
      change({ reads, extract });
    });
    parent.append(item);
    return item;
  }
  if (which === "rule") {
    const first = new Set(USUAL_KINDS);
    for (const kind of kinds) if (kind) first.add(kind);
    const kindEntry = (parent: Element, kind: string) =>
      check(
        parent,
        kindName(kind),
        () => (reads.kinds.includes(kind) ? "true" : "false"),
        (on) => {
          reads = {
            // No control shows this old filter, so none of its effect may stay.
            withDoi: false,
            kinds: on
              ? [...reads.kinds, kind]
              : reads.kinds.filter((k) => k !== kind),
          };
        },
        () => reads.kinds.length === 1 && reads.kinds[0] === kind,
      );
    for (const kind of byName(first, kindName)) kindEntry(popup, kind);
    const sub = branch(words("other-kinds"));
    const names = new Set([
      ...reads.kinds,
      ...Zotero.ItemTypes.getTypes().map((t) => t.name),
    ]);
    for (const kind of byName(names, kindName))
      if (
        !first.has(kind) &&
        !["note", "attachment", "annotation"].includes(kind)
      )
        kindEntry(sub, kind);
  } else {
    const groups = Map.groupBy(
      Object.keys(fields),
      (id) => fields[id].group ?? "other",
    );
    for (const [name, ids] of byName(groups, ([name]) =>
      words("group-" + name),
    )) {
      const select = (keys: string[], on: boolean) => {
        extract = on
          ? [...new Set([...extract, ...keys])]
          : extract.filter(
              (id) => ALWAYS_FIELDS.includes(id) || !keys.includes(id),
            );
      };
      const sub = branch(words("group-" + name));
      check(
        sub,
        words("show-all"),
        () => groupTick(ids, extract),
        (on) => select(ids, on),
      ).setAttribute("data-whole", name);
      sub.append(document.createXULElement("menuseparator"));
      for (const id of byName(ids, (id) => fieldName(fields, id))) {
        const fixed = ALWAYS_FIELDS.includes(id);
        check(
          sub,
          fieldName(fields, id) + (fixed ? " · " + words("required") : ""),
          () => groupTick([id], extract),
          (on) => select([id], on),
          () => fixed,
        );
      }
    }
  }
  for (const update of refresh) update();
  // Zotero's document capture listener closes the popup and replays commands
  // even with closemenu="none". Take only our checks (including the submenu)
  // one step earlier, so each command runs once with the popup still open.
  const win = document.defaultView!;
  function command(event: Event) {
    const run = event.target && commands.get(event.target);
    if (!run) return;
    event.stopPropagation();
    run();
  }
  function cleanup() {
    win.removeEventListener("command", command, true);
    popup.remove();
    anchor.setAttribute("aria-expanded", "false");
  }
  popup.addEventListener("popuphidden", (event: Event) => {
    if (event.target !== popup) return;
    cleanup();
    closed?.();
  });
  anchor.setAttribute("aria-expanded", "true");
  win.addEventListener("command", command, true);
  try {
    popup.openPopup(anchor, "after_start", 0, 0, false, false, null);
  } catch (error) {
    cleanup();
    throw error;
  }
  return popup;
}

export function selectorButton(
  document: Document,
  which: "rule" | "data",
  choice: Selection,
  fields: Record<string, FieldBody>,
) {
  const button = htmlElement(document, "button");
  button.className = "data-selector";
  button.dataset.act = which;
  button.setAttribute("aria-haspopup", "menu");
  const sign = htmlElement(document, "span");
  sign.className =
    "data-button-sign data-sign-" +
    (which === "rule" ? "item-type" : "data-type");
  sign.setAttribute("aria-hidden", "true");
  const name = words(which === "rule" ? "kind" : "data-type");
  button.append(sign, htmlElement(document, "span", name));
  labelSelector(button, choice, fields);
  return button;
}

/** The button says what is chosen from; what is chosen stands under the pointer. */
export function labelSelector(
  button: HTMLElement,
  choice: Selection,
  fields: Record<string, FieldBody>,
) {
  const which = button.dataset.act as "rule" | "data";
  button.title = selectorLabel(which, choice, fields);
}
