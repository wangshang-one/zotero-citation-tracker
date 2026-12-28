/** Native selectors shared by the feature window's controls. */
export type WindowDropdown = XULMenuListElement & {
  title: string;
  setOptionLabel(value: string, label: string): void;
  setOptionHidden(value: string, hidden: boolean): void;
  setOptionDisabled(value: string, disabled: boolean): void;
};
export interface WindowDropdownOption {
  readonly value: string;
  readonly label: string;
  readonly attributes?: Readonly<Record<string, string>>;
}
export function createWindowDropdown(
  document: Document,
  options: {
    /** The data attribute naming this control, e.g. "data-map-mode". */
    readonly data: string;
    readonly label: string;
    readonly choices: readonly WindowDropdownOption[];
    readonly onCommand: (value: string) => void;
    readonly classList?: readonly string[];
    /** When given, the control records a narrowing-filter state for
     * the values it returns true for, e.g. a narrowing filter. */
    readonly pressedWhen?: (value: string) => boolean;
  },
): WindowDropdown {
  const doc = document as Document & {
    createXULElement(name: string): Element;
  };
  const control = doc.createXULElement("menulist") as WindowDropdown;
  control.setAttribute("native", "true");
  control.setAttribute(options.data, "true");
  control.setAttribute("aria-label", options.label);
  if (options.classList) control.classList.add(...options.classList);
  const popup = doc.createXULElement("menupopup");
  const items = new Map<string, Element>();
  for (const choice of options.choices) {
    const item = doc.createXULElement("menuitem");
    item.setAttribute("value", choice.value);
    item.setAttribute("label", choice.label);
    for (const [name, value] of Object.entries(choice.attributes ?? {}))
      item.setAttribute(name, value);
    popup.append(item);
    items.set(choice.value, item);
  }
  control.append(popup);
  control.setAttribute("value", options.choices[0]?.value ?? "");
  Object.defineProperty(control, "title", {
    get: () => control.getAttribute("tooltiptext") ?? "",
    set: (text: string) => control.setAttribute("tooltiptext", text),
  });
  control.setOptionLabel = (value, label) => {
    const item = items.get(value);
    if (!item || item.getAttribute("label") === label) return;
    item.setAttribute("label", label);
    if (control.value === value) control.setAttribute("label", label);
  };
  control.setOptionHidden = (value, hidden) => {
    const item = items.get(value);
    if (item) {
      if (hidden) item.setAttribute("hidden", "true");
      else item.removeAttribute("hidden");
    }
  };
  control.setOptionDisabled = (value, disabled) => {
    const item = items.get(value);
    if (item) {
      if (disabled) item.setAttribute("disabled", "true");
      else item.removeAttribute("disabled");
    }
  };
  const updateState = () => {
    if (options.pressedWhen)
      control.setAttribute(
        "data-filter-active",
        String(options.pressedWhen(control.value)),
      );
  };
  control.addEventListener("select", updateState);
  control.addEventListener("command", () => {
    updateState();
    options.onCommand(control.value);
  });
  return control;
}

/** One choice of a `WindowRadioMenu`, under its heading. */
export interface WindowRadioGroup {
  readonly name: string;
  readonly heading: string;
  readonly choices: readonly WindowDropdownOption[];
}
/** A button whose native menu holds several single choices. */
export type WindowRadioMenu = XULElement & {
  title: string;
  /** Marks the one chosen entry of a group. */
  setChosen(name: string, value: string): void;
  setOptionDisabled(name: string, value: string, disabled: boolean): void;
};
export function createWindowRadioMenu(
  document: Document,
  options: {
    /** The data attribute naming this control. */
    readonly data: string;
    readonly label: string;
    /** The sign before the word. */
    readonly image: string;
    readonly groups: readonly WindowRadioGroup[];
    /** An entry's name where its heading is not read with it. */
    readonly entryName: (heading: string, entry: string) => string;
    /** The entries show what `setChosen` was told, not the click. */
    readonly onCommand: (name: string, value: string) => void;
  },
): WindowRadioMenu {
  const doc = document as Document & {
    createXULElement(name: string): Element;
  };
  const control = doc.createXULElement("button") as WindowRadioMenu;
  control.setAttribute("type", "menu");
  control.setAttribute(options.data, "true");
  control.setAttribute("label", options.label);
  control.setAttribute("image", options.image);
  const popup = doc.createXULElement("menupopup");
  const items = new Map<string, Element[]>();
  for (const { name, heading, choices } of options.groups) {
    if (items.size) popup.append(doc.createXULElement("menuseparator"));
    // The button names a single group already.
    if (options.groups.length > 1) {
      const caption = doc.createXULElement("menucaption");
      caption.setAttribute("label", heading);
      popup.append(caption);
    }
    items.set(
      name,
      choices.map(({ value, label }) => {
        const item = doc.createXULElement("menuitem");
        for (const [attribute, text] of Object.entries({
          type: "radio",
          name,
          value,
          label,
          "aria-label": options.entryName(heading, label),
          autocheck: "false",
          // One visit can set more than one group.
          closemenu: "none",
        }))
          item.setAttribute(attribute, text);
        popup.append(item);
        return item;
      }),
    );
  }
  control.append(popup);
  // Zotero closes a menu before its command runs, whatever `closemenu` says,
  // because a dialog that opens meanwhile misbehaves (its customElements.js
  // listens on the document). These entries open none: the window sees the
  // command first, and the menu stays open.
  document.defaultView!.addEventListener(
    "command",
    (event: Event) => {
      const item = event.target as Element;
      if (item.parentNode !== popup) return;
      event.stopPropagation();
      options.onCommand(
        item.getAttribute("name")!,
        item.getAttribute("value")!,
      );
    },
    true,
  );
  Object.defineProperty(control, "title", {
    get: () => control.getAttribute("tooltiptext") ?? "",
    set: (text: string) => control.setAttribute("tooltiptext", text),
  });
  control.setChosen = (name, value) => {
    for (const item of items.get(name) ?? [])
      if (item.getAttribute("value") === value)
        item.setAttribute("checked", "true");
      else item.removeAttribute("checked");
  };
  control.setOptionDisabled = (name, value, disabled) => {
    const item = items
      .get(name)
      ?.find((entry) => entry.getAttribute("value") === value);
    if (disabled) item?.setAttribute("disabled", "true");
    else item?.removeAttribute("disabled");
  };
  return control;
}
