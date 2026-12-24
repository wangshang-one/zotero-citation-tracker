/**
 * An automatic pass takes the due papers in random order. For a suite whose cases name
 * the papers in the order of their last checks, as its hooks: the pass draws with
 * `Math.random`, from the list with the oldest check first (scheduleContract.ts), and
 * this value leaves the list as it is.
 */
const { random } = Math;

export function oldestCheckFirst(): void {
  Math.random = () => 1 - Number.EPSILON;
}

export function randomOrder(): void {
  Math.random = random;
}
