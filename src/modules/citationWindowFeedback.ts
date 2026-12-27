import { uiActionErrorMessage } from "./asyncUiAction";
import { getString } from "../utils/locale";
import { paneFooterFor } from "./paneFooter";

/**
 * Where a message belongs: an element inside the region it concerns (its
 * card, or the pane whose footer should show it), a document alone for
 * window-level conditions, or both when the anchor's own document cannot be
 * read back (fixtures). Feedback stays in the originating view and never
 * activates another window.
 */
export type CitationFeedbackTarget =
  | Document
  | Element
  | { document: Document | null; anchor?: Element | null }
  | null;

function resolveTarget(target: CitationFeedbackTarget): {
  document: Document | null;
  anchor: Element | null;
} {
  if (!target) return { document: null, anchor: null };
  // The explicit form carries its own document; an element reports through
  // its owner; anything else is the document itself (a fixture document is
  // not a DOM node, so it is recognised by exclusion rather than nodeType).
  if ("document" in target)
    return { document: target.document, anchor: target.anchor ?? null };
  if ("nodeType" in target && target.nodeType !== 9)
    return {
      document: (target as Element).ownerDocument,
      anchor: target as Element,
    };
  return { document: target as Document, anchor: null };
}

const query = (root: ParentNode | null | undefined, selector: string) =>
  root && typeof root.querySelector === "function"
    ? root.querySelector(selector)
    : null;

/**
 * The pane footer is the one place for transient information (user decision
 * 2026-09-23, doc/archive/CENTER_MERGE_PLAN.md): a message lands in the footer of
 * the pane its anchor sits in, else the document's detail pane, else any
 * pane. A message about a card names the card's work and offers to scroll it
 * into view. Every plugin window mounts footers; a document without one
 * shows nothing (a fault is still in the error console).
 */
function showCitationWindowFeedback(
  target: CitationFeedbackTarget,
  text: string,
  role: "alert" | "status",
  action?: { label: string; run: () => void },
): void {
  const { document, anchor } = resolveTarget(target);
  if (!document?.defaultView || document.defaultView.closed) return;
  const scope =
    anchor?.closest("[data-feedback-scope]") ??
    query(document, '[data-feedback-scope="detail"]') ??
    query(document, "[data-feedback-scope]");
  const footer = paneFooterFor(scope);
  if (!footer) return;
  const card = anchor?.closest(".cc-card");
  const subject = card?.querySelector("h3")?.textContent?.trim();
  footer.addMessage({
    text: subject ? `${subject} — ${text}` : text,
    role,
    action:
      action ??
      (card
        ? {
            label: getString("center-message-show"),
            run: () => {
              (card as HTMLElement).scrollIntoView({ block: "nearest" });
              const button = card.querySelector<HTMLElement>(
                "button:not(:disabled)",
              );
              // A card does nothing by itself; Tab goes on from there.
              if (!button) (card as HTMLElement).tabIndex = -1;
              (button ?? (card as HTMLElement)).focus?.({
                preventScroll: true,
              });
            },
          }
        : undefined),
  });
}

/** Reports an actual fault. It is recorded in the Zotero error console. */
export function reportCitationWindowError(
  target: CitationFeedbackTarget,
  error: unknown,
): void {
  Zotero.logError(error as Error);
  showCitationWindowFeedback(target, uiActionErrorMessage(error), "alert");
}

/**
 * Reports an expected condition, such as a destination that can no longer be
 * selected. A normal interface state is not a fault, so this never reaches the
 * Zotero error console and never fabricates an Error to carry plain text.
 */
export function reportCitationWindowNotice(
  target: CitationFeedbackTarget,
  message: string,
  action?: { label: string; run: () => void },
): void {
  showCitationWindowFeedback(target, message, "status", action);
}
