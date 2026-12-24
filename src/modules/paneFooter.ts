import { getString } from "../utils/locale";

/**
 * The one place for a pane's transient information (doc/archive/CENTER_MERGE_PLAN.md,
 * "Footers"): a fixed footer at the pane's bottom with three row kinds —
 * a progress row (bar, text and the control that stops the run), status
 * rows that persist while their condition holds, and dismissible message
 * rows capped at three so the footer can never grow into the pane. Hidden
 * entirely while it has nothing to show, so it takes no space.
 */
export interface PaneFooterProgress {
  readonly text: string;
  /** Omitted: an indeterminate bar. */
  readonly value?: number;
  readonly max?: number;
  readonly control?: { readonly label: string; readonly action: () => void };
}

export interface PaneFooterMessage {
  readonly text?: string;
  /** Rich content instead of, or after, the text. */
  readonly content?: readonly Node[];
  readonly action?: { readonly label: string; readonly run: () => void };
  /** "alert" for failures (the default), "status" for expected outcomes. */
  readonly role?: "alert" | "status";
}

export const PANE_FOOTER_MESSAGE_LIMIT = 3;
/** How long a transient notice stays (user decision 2026-09-23: the footer
 * is a passing reminder; lasting conditions show on the controls). */
export const PANE_FOOTER_NOTICE_MS = 5000;

export interface PaneFooterNotice extends PaneFooterMessage {
  /** Stays until dismissed or cleared instead of fading after the delay. */
  readonly sticky?: boolean;
}

const registry = new WeakMap<Element, PaneFooter>();

/** The footer registered for a feedback scope element, if any. */
export function paneFooterFor(
  scope: Element | null | undefined,
): PaneFooter | undefined {
  return scope ? registry.get(scope) : undefined;
}

export class PaneFooter {
  readonly element: HTMLElement;
  readonly progressRow: HTMLElement;
  private readonly bar: HTMLProgressElement;
  private readonly text: HTMLElement;
  private readonly control: HTMLButtonElement;
  private controlAction?: () => void;
  private readonly statusHost: HTMLElement;
  private readonly statuses = new Map<string, HTMLElement>();
  private readonly messages: HTMLElement;
  private readonly notices = new Map<
    string,
    { signature: string; row?: HTMLElement; timer?: number }
  >();

  constructor(
    private readonly document: Document,
    options: {
      /** Registers the footer for `paneFooterFor` lookups from this scope. */
      scope?: Element;
      /** Legacy element ids kept for existing fixtures. */
      ids?: {
        progress?: string;
        bar?: string;
        text?: string;
        control?: string;
      };
      controlQuiet?: boolean;
    } = {},
  ) {
    const html = <K extends keyof HTMLElementTagNameMap>(
      tag: K,
      className?: string,
    ) => {
      const element = document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        tag,
      ) as HTMLElementTagNameMap[K];
      if (className) element.className = className;
      return element;
    };
    this.element = html("footer", "cc-pane-footer");
    this.element.setAttribute("aria-live", "polite");
    this.element.hidden = true;
    this.progressRow = html("div", "cc-pane-progress");
    this.progressRow.style.display = "none";
    if (options.ids?.progress) this.progressRow.id = options.ids.progress;
    this.bar = html("progress");
    this.bar.max = 1;
    if (options.ids?.bar) this.bar.id = options.ids.bar;
    this.text = html("div", "cc-pane-progress-text");
    if (options.ids?.text) this.text.id = options.ids.text;
    this.control = html("button");
    this.control.type = "button";
    if (options.controlQuiet !== false) this.control.classList.add("cc-quiet");
    if (options.ids?.control) this.control.id = options.ids.control;
    this.control.hidden = true;
    this.control.addEventListener("click", () => this.controlAction?.());
    this.progressRow.append(this.bar, this.text, this.control);
    this.statusHost = html("div", "cc-pane-statuses");
    this.messages = html("div", "cc-pane-messages");
    this.element.append(this.progressRow, this.statusHost, this.messages);
    if (options.scope) registry.set(options.scope, this);
  }

  /** The run in progress, or null when none. */
  setProgress(progress: PaneFooterProgress | null): void {
    if (!progress) {
      this.progressRow.style.display = "none";
      this.controlAction = undefined;
      this.control.hidden = true;
      this.refresh();
      return;
    }
    this.progressRow.style.display = "grid";
    this.text.textContent = progress.text;
    this.text.title = progress.text;
    if (progress.value === undefined) this.bar.removeAttribute("value");
    else {
      this.bar.max = Math.max(progress.max ?? 1, 1);
      this.bar.value = Math.min(progress.value, this.bar.max);
    }
    if (progress.control) {
      this.control.textContent = progress.control.label;
      this.controlAction = progress.control.action;
      this.control.hidden = false;
    } else {
      this.controlAction = undefined;
      this.control.hidden = true;
    }
    this.refresh();
  }

  /** A persistent condition (text or rich content); null removes it. */
  setStatus(key: string, text: string | readonly Node[] | null): void {
    const existing = this.statuses.get(key);
    if (!text || (Array.isArray(text) && !text.length)) {
      existing?.remove();
      this.statuses.delete(key);
      this.refresh();
      return;
    }
    if (existing) {
      if (typeof text === "string") {
        if (existing.textContent !== text) existing.textContent = text;
      } else existing.replaceChildren(...text);
      return;
    }
    const row = this.document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "p",
    ) as HTMLElement;
    row.className = "cc-pane-status";
    row.setAttribute("role", "status");
    row.dataset.paneStatus = key;
    if (typeof text === "string") row.textContent = text;
    else row.replaceChildren(...text);
    this.statuses.set(key, row);
    this.statusHost.append(row);
    this.refresh();
  }

  clearStatuses(): void {
    for (const row of this.statuses.values()) row.remove();
    this.statuses.clear();
    this.refresh();
  }

  /** A one-off result or failure: dismissible, newest last, at most three. */
  addMessage(message: PaneFooterMessage): HTMLElement {
    const html = <K extends keyof HTMLElementTagNameMap>(tag: K) =>
      this.document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        tag,
      ) as HTMLElementTagNameMap[K];
    const row = html("div");
    row.className = "cc-pane-message";
    row.setAttribute("role", message.role ?? "alert");
    if (message.text) {
      const text = html("span");
      text.textContent = message.text;
      row.append(text);
    }
    if (message.content) row.append(...message.content);
    if (message.action) {
      const action = html("button");
      action.type = "button";
      action.textContent = message.action.label;
      action.addEventListener(
        "click",
        () => {
          message.action!.run();
          row.remove();
          this.refresh();
        },
        { once: true },
      );
      row.append(action);
    }
    const dismiss = html("button");
    dismiss.type = "button";
    dismiss.className = "cc-quiet cc-pane-dismiss";
    dismiss.textContent = "×";
    dismiss.setAttribute("aria-label", getString("citation-feedback-dismiss"));
    dismiss.addEventListener(
      "click",
      () => {
        row.remove();
        this.refresh();
      },
      { once: true },
    );
    row.append(dismiss);
    this.messages.append(row);
    while (this.messages.children.length > PANE_FOOTER_MESSAGE_LIMIT)
      this.messages.firstElementChild?.remove();
    this.refresh();
    return row;
  }

  /**
   * A keyed transient notice for a condition: shown when the condition
   * appears or its wording changes, gone after the delay (or on dismiss;
   * sticky ones stay), and not shown again by repeated renders of the same
   * condition. `null` clears it so the next appearance shows again.
   */
  announce(key: string, notice: PaneFooterNotice | null): void {
    const current = this.notices.get(key);
    if (!notice) {
      if (current) this.forgetNotice(key, current);
      return;
    }
    const signature = JSON.stringify([
      notice.text ?? "",
      notice.role ?? "",
      Boolean(notice.sticky),
      notice.content?.map((node) => node.textContent) ?? [],
    ]);
    if (current?.signature === signature) return;
    if (current) this.forgetNotice(key, current);
    const row = this.addMessage(notice);
    const entry: { signature: string; row?: HTMLElement; timer?: number } = {
      signature,
      row,
    };
    const view = this.document.defaultView as Window | null;
    if (!notice.sticky && typeof view?.setTimeout === "function")
      entry.timer = view.setTimeout(() => {
        entry.timer = undefined;
        row.remove();
        entry.row = undefined;
        this.refresh();
      }, PANE_FOOTER_NOTICE_MS);
    this.notices.set(key, entry);
  }

  private forgetNotice(
    key: string,
    entry: { row?: HTMLElement; timer?: number },
  ): void {
    const view = this.document.defaultView as Window | null;
    if (entry.timer !== undefined && typeof view?.clearTimeout === "function")
      view.clearTimeout(entry.timer);
    entry.row?.remove();
    this.notices.delete(key);
    this.refresh();
  }

  clearMessages(): void {
    this.messages.replaceChildren();
    this.refresh();
  }

  private refresh(): void {
    this.element.hidden =
      this.progressRow.style.display === "none" &&
      !this.statuses.size &&
      !this.messages.children.length;
  }
}
