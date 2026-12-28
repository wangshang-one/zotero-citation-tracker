---
name: citation-tracker-ui
description: How the interface of Zotero Citation Tracker looks and where its colours, sizes, signs and shared parts stand. Read before you add or change anything visible in the plugin - the main window, a card, a menu, the Map, the settings pane.
---

# Interface of Zotero Citation Tracker

1. Read [the main window design](../../../doc/design/MAIN_WINDOW_DESIGN.md) for what the window follows and why, with the user's
   decisions. What the views do: [the Center](../../../doc/design/CITATION_CENTER_DESIGN.md) and
   [the Map](../../../doc/design/CITATION_MAP_DESIGN.md). For the settings pane read
   [its guide](../../../doc/PREFERENCES_UI_GUIDE.md) instead: it follows Zotero's own settings.
2. Take every colour, size, corner and ground from [windowValues.css](../../../addon/content/windowValues.css) by its name. A new
   value goes there, with a form for the dark tone, the material and forced colours.
3. Use the part that exists before you make one: `sharedWindow.css` (controls), `windowMenus.css` (menus), `paneFooter.ts` (what a
   view reports), `workCard.ts` (a work), `resultRow.ts` (a row).
4. Zotero's own windows, menus and signs are never changed (the user), except the icons of the collections in the left pane, which carry their state (the user, 2026-12-28); texts stand in English and in Chinese.
5. Check: `npm run check:styles`, the tests of what you touched, and pictures of the real window in both tones and languages,
   taken from the test window alone.
