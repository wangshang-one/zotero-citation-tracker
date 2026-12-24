declare const _globalThis: {
  [key: string]: any;
  Zotero: _ZoteroTypes.Zotero;
  ztoolkit: ZToolkit;
  addon: typeof addon;
};

declare type ZToolkit = ReturnType<
  typeof import("../src/utils/ztoolkit").createZToolkit
>;

declare const ztoolkit: ZToolkit;

declare const rootURI: string;

declare const addon: import("../src/addon").default;

declare const __env__: "production" | "development" | "test";

/** True only in the test and store builds of the tracker store (stage 1,
 * package 3); see `src/utils/trackerStoreSwitch.ts`. Test bundles lack it. */
declare const __trackerStore__: boolean | undefined;

declare namespace Zotero {
  const SyncedSettings: {
    get(libraryID: number, setting: string): unknown;
    clear(
      libraryID: number,
      setting: string,
      options?: { skipDeleteLog?: boolean },
    ): Promise<boolean>;
  };
}
