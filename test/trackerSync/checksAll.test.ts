/**
 * C12: every paper has one time at which it is asked for (17.13 of the design), or a
 * reason that the user sees. An enumeration of what the store, the kept failures and the
 * events say of a paper and of what OpenAlex answers, all as papers of one pass; the
 * answers that end a pass are not among them.
 * `checksAllDrawn` has the same with the drawn time.
 */
import { oneTimeForEveryPaper } from "./checksCases";

oneTimeForEveryPaper(0);
