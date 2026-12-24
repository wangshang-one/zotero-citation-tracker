/** Native single-choice selectors shared by the feature window toolbar. */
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
