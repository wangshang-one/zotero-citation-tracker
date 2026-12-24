// Manual isolated native benchmark; not part of default CI.
import { Config, Test } from "zotero-plugin-scaffold";
import process from "node:process";
// Scaffold stops its owned child; never kill unrelated Zotero windows.
process.env.ZOTERO_PLUGIN_KILL_COMMAND =
  JSON.stringify(process.execPath) + ' -e "process.exit(0)"';
const context = await Config.loadConfig();
context.test.entries = ["artifacts/sync-monitor-performance"];
context.test.watch = false;
await new Test(context).run();
