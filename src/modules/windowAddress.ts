import { config, version } from "../../package.json";

// Gecko caches chrome documents by address across add-on updates.
export function windowAddress(
  name: "citationCenter" | "citationDestination",
): string {
  const instance = (Zotero as unknown as Record<string, typeof addon>)[
    config.addonInstance
  ];
  const { buildTime } = instance.data;
  return `chrome://${config.addonRef}/content/${name}.xhtml?version=${version}&build=${encodeURIComponent(buildTime)}`;
}
