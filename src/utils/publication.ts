/**
 * The one publication check of stage 1, package 3 (design P2). An asynchronous
 * operation takes a ticket at its start: the values, then, of everything its
 * result depends on (its request or render, the store and index generations,
 * the selection, the view's lifetime, the credential). Whatever the operation
 * changes outside itself, it changes through `publishIf`. An operation that was
 * overtaken is not cancelled; it finds its ticket behind and changes nothing.
 */
export type PublicationTicket = readonly {
  readonly captured: unknown;
  current(): unknown;
}[];

/** Captures the present value of each component. */
export function publicationTicket(
  ...components: readonly (() => unknown)[]
): PublicationTicket {
  return components.map((current) => ({ captured: current(), current }));
}

/** Whether no component changed since the ticket was taken. For stopping
 * work early; an effect goes through `publishIf`. */
export function ticketCurrent(ticket: PublicationTicket): boolean {
  return ticket.every(({ captured, current }) => captured === current());
}

/** Runs the effect when the ticket is current, and says whether it did. */
export function publishIf(
  ticket: PublicationTicket,
  effect: () => void,
): boolean {
  if (!ticketCurrent(ticket)) return false;
  effect();
  return true;
}
