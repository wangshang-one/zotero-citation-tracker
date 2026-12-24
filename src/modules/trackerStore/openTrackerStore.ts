import type { OpenOptions, StoreEnvironment, StoreOpening } from "./contract";
import { gate } from "./startupGate";

export function openTrackerStore(
  environment: StoreEnvironment,
  options?: OpenOptions,
): Promise<StoreOpening> {
  return gate(environment, options);
}
