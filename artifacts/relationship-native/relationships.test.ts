// Native Zotero fixtures; each imported suite uses synthetic data only.
import "../../test/typography.test";
import "../../test/citationGraphSvg.test";
import "../../test/citationPresentation.test";
import "../../test/trackingColumn.test";
import "../../test/collectionTreeCitationBadges.test";
import "../../test/referenceCenter.test";
import "../../test/citationCenterView.test";
import "../../test/citationCenterResize.test";
import "../../test/centerLifecycle.test";
import "../../test/relationshipWindows.test";
// Actual add-on disable/enable runs last, after private-facade window fixtures.
import "../../test/zzNativeLocalizationLifecycle.test";
