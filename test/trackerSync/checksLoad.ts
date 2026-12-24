/** What a load of the plugin's code offers the cases beside its runtime and client:
 * its automatic checks. zotero-plugin.config.ts gives each computer a load. */
export {
  getAutomaticCheckRecoverySummary,
  restartAutomaticCitationChecks,
  runAutomaticCitationCheck,
  scheduleAutomaticCheckAfterConfigurationChange,
  setAutomaticCheckCoordination,
  startAutomaticCitationChecks,
  stopAutomaticCitationChecks,
} from "../../src/modules/automaticCheck";
export { currentAutomaticCheckPause } from "../../src/modules/automaticCheckPause";
export { fetchItemCitationCheck } from "../../src/modules/doi";
export { invalidateEffectiveMonitoringIndex } from "../../src/modules/effectiveMonitoring";
export {
  startMonitoringProjection,
  stopMonitoringProjection,
} from "../../src/modules/monitoringProjection";
export { refreshOpenAlexHealth } from "../../src/modules/openAlexHealth";
export { clearOpenAlexRequestAdmission } from "../../src/modules/openalex";
export {
  clearOpenAlexCredentialCache,
  initializeOpenAlexCredential,
  setOpenAlexApiKey,
} from "../../src/modules/openAlexCredentialStore";
