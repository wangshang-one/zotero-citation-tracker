import { config } from "../package.json";
import type { ColumnOptions } from "zotero-plugin-toolkit";
import hooks from "./hooks";
import { createZToolkit } from "./utils/ztoolkit";
import { trackerStoreEnabled } from "./utils/trackerStoreSwitch";
import type { RelationshipService } from "./modules/relationshipService";

class Addon {
  public data: {
    alive: boolean;
    config: typeof config;
    // Env type, see build.js
    env: "development" | "production" | "test";
    initialized?: boolean;
    /** The build switch of the tracker store, for test bundles that are built
     * without it (`src/utils/trackerStoreSwitch.ts`). */
    readonly trackerStore: boolean;
    relationships?: RelationshipService;
    readonly ztoolkit: ZToolkit;
    locale?: {
      current: any;
    };
    prefs?: {
      window: Window;
      columns: Array<ColumnOptions>;
      rows: Array<{ [dataKey: string]: string }>;
    };
  };
  // Lifecycle hooks
  public hooks: typeof hooks;
  // APIs
  public api: object;

  constructor() {
    this.data = {
      alive: true,
      config,
      env: __env__,
      initialized: false,
      trackerStore: trackerStoreEnabled(),
      ztoolkit: createZToolkit(),
    };
    this.hooks = hooks;
    this.api = {};
  }
}

export default Addon;
