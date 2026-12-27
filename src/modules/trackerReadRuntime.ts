import { trackerMonitoringPeek as peekTrackerMonitoring } from "./trackerStoreAccess";
import {
  createTrackerReadAPI,
  publishTrackerReadAPI,
  TRACKER_READ_TOPIC,
  type TrackerReadSource,
} from "./trackerReadAPI";
import { StoreTrackerReadSource } from "./trackerReadStore";

export function startTrackerReadRuntime(
  own: (dispose: () => void) => void,
): () => void {
  // Publishing is inert: no snapshot/cache/monitoring read happens here.
  const runtimeEpoch = Services.uuid
    .generateUUID()
    .toString()
    .replace(/[{}-]/g, "");
  return publish(
    new StoreTrackerReadSource(runtimeEpoch, peekTrackerMonitoring),
    runtimeEpoch,
    own,
  );
}
function publish(
  source: TrackerReadSource,
  runtimeEpoch: string,
  own: (dispose: () => void) => void,
): () => void {
  const api = createTrackerReadAPI(source, runtimeEpoch);
  return publishTrackerReadAPI(
    addon,
    api,
    (kind, handle) => {
      Services.obs.notifyObservers(
        { wrappedJSObject: { instance: addon, api: handle } },
        TRACKER_READ_TOPIC,
        kind,
      );
    },
    own,
  );
}
