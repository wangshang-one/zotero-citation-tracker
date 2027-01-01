import { getString } from "../utils/locale";
import { citationCoverageUnavailableMessage } from "./citationCoverageState";
import { recheckItemCitationAvailability } from "./doi";
import { openAlexErrorMessage } from "./openalex";

export interface AvailabilityQuestionHost {
  /** False once the plugin has stopped. */
  running(): boolean;
  tell(message: string): void;
  /** Whether to check the citations of the work with this DOI now. */
  ask(doi: string): boolean;
  /** Opens the window and checks the paper there. */
  check(item: Zotero.Item): Promise<void>;
}

/** Looks up whether OpenAlex knows a paper, says so and offers to check its
 * citations. The lookup and the question both take their time: a plugin that
 * stopped during either says, opens and keeps nothing any more. */
export async function askAvailability(
  item: Zotero.Item,
  host: AvailabilityQuestionHost,
  recheck: typeof recheckItemCitationAvailability = recheckItemCitationAvailability,
): Promise<void> {
  let result: Awaited<ReturnType<typeof recheck>>;
  try {
    result = await recheck(item, undefined, () => host.running());
  } catch (error) {
    if (!host.running()) return;
    Zotero.logError(error as Error);
    host.tell(
      `${getString("citation-availability-check-failed")}\n\n${openAlexErrorMessage(error)}`,
    );
    return;
  }
  if (!host.running()) return;
  if (result.kind === "unavailable") {
    if (result.reason === "other-work") {
      host.tell(citationCoverageUnavailableMessage(result.reason));
      return;
    }
    host.tell(
      result.reason === "openalex-not-found"
        ? `${getString("citation-availability-not-found", {
            args: { doi: result.doi },
          })}\n\n${getString("citation-availability-not-found-next")}`
        : `${getString("citation-availability-unavailable")}\n\n${citationCoverageUnavailableMessage(result.reason)}`,
    );
    return;
  }
  if (host.ask(result.doi) && host.running()) await host.check(item);
}
