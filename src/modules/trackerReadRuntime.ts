import { TrackerReadFacade } from "./trackerReadFacade";
import { nativeTrackerCacheIO } from "./trackerReadNativeCache";
import {
  localStateRuntimeEpoch,
  readLocalStateSnapshot,
} from "./localStateAccess";
import { trackerMonitoringPeek as peekTrackerMonitoring } from "./trackerStoreAccess";
import {
  trackerCacheRevision,
  trackerCacheWriteInProgress,
} from "./trackerReadRevisions";
import {
  createTrackerReadAPI,
  publishTrackerReadAPI,
  TRACKER_READ_TOPIC,
  type TrackerReadSource,
} from "./trackerReadAPI";
import { StoreTrackerReadSource } from "./trackerReadStore";
import { trackerStoreEnabled } from "../utils/trackerStoreSwitch";

export function startTrackerReadRuntime(
  own: (dispose: () => void) => void,
): () => void {
  // Publishing is inert: no snapshot/cache/monitoring read happens here.
  const runtimeEpoch = Services.uuid
    .generateUUID()
    .toString()
    .replace(/[{}-]/g, "");
  // Under the tracker store switch the records and relations come from the
  // store; the JSON state and the native cache are not read.
  if (trackerStoreEnabled())
    return publish(
      new StoreTrackerReadSource(runtimeEpoch, peekTrackerMonitoring),
      runtimeEpoch,
      own,
    );
  const sourceEpoch = localStateRuntimeEpoch();
  const facade = new TrackerReadFacade({
    snapshot() {
      if (
        sourceEpoch !== localStateRuntimeEpoch() ||
        trackerCacheWriteInProgress()
      )
        return undefined;
      const snapshot = readLocalStateSnapshot();
      return snapshot
        ? {
            runtimeEpoch,
            revision: snapshot.revision,
            citationState: snapshot.payload.citationState,
          }
        : undefined;
    },
    monitoring: peekTrackerMonitoring,
    cacheRevision: trackerCacheRevision,
    cache: nativeTrackerCacheIO(),
  });
  return publish(facade, runtimeEpoch, own);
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
