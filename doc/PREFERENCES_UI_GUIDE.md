# Citation Tracker preferences UI guide

This document is mandatory reading before changing the Citation Tracker
settings pane. Its purpose is to keep the page visually consistent across
contributors and future Codex accounts.

## Source of truth

Follow Zotero's own preference-pane structure before adding custom CSS:

- [Zotero 7 preference-pane documentation](https://www.zotero.org/support/dev/zotero_7_for_developers#preference_panes)
- Zotero's `preferences_general.xhtml` and `preferences_sync.xhtml`
- Zotero's preference stylesheets shipped with the application

Use supported Zotero APIs and native classes such as `main-section` and
`indented-pref`. Do not copy another plugin's arbitrary dimensions when Zotero
already supplies the relevant behavior.

## Visual hierarchy

1. **Pane title.** Keep the pane-level “Zotero Citation Tracker” heading supplied by
   Zotero. Do not remove, restyle, or duplicate it in plugin markup; allowing
   the host preferences UI to render it preserves Zotero's default structure.
2. **Feature title.** Citation Checks, OpenAlex Connection, Supabase Connection,
   and Sync Data are peers. Each visible feature must be a
   top-level `groupbox` with a `<label><html:h2>…</html:h2></label>` title. Do
   not set their font size, weight, or vertical margins in plugin CSS; Zotero's
   stylesheet owns these values. English feature titles use Title Case.
3. **Subheading.** Use an `h3` only to divide controls within one feature when a
   real subdivision needs a visible name. It must be visibly smaller and closer to its
   following controls than a feature title is to the next feature. English
   subheadings also use Title Case.
4. **Setting row.** Peer switches and fields use normal body text and the native
   control rhythm. Field labels end with a localized colon. Compact choices use
   Zotero's native `menulist native="true"`, which supplies platform-appropriate
   height, corners, typography, alignment, and intrinsic width. Do not add a
   uniform section-sized gap between every row.
5. **Dependent setting.** Place a child option after its parent and apply
   `indented-pref`. Disable the child controls and visually de-emphasize the
   whole child region when the parent is off. Do not use vertical rules, cards,
   or borders merely to express nesting.
6. **Explanatory or status text.** Keep it adjacent to the control it explains,
   use secondary text color, and give it less spacing than a new setting or
   subheading. What cannot be undone stands beside its button in normal text color. Long paths and diagnostics may use custom wrapping.

Place each feature's complete content below its title in one native
`indented-pref` container. Sync Data uses **Local Data** and **Cloud Data** as peer `h3`
subheadings within that single content level. Keep their read-only values visible
in normal, empty, loading, signed-out, and unavailable states. **Device List**
and its controls and entries likewise share the Supabase Connection content
level; do not add a second indentation level. Developer snapshot export/import
remains an internal recovery capability and is hidden from the ordinary settings
pane. Since the build switch of the tracker store is on, **Sync Data**, **Device List** and the
sync frequencies are hidden too: they belong to the old synchronization, and
**Supabase Connection** holds the controls of the new one.

The spacing hierarchy is therefore:

```text
feature group (largest separation; Zotero-owned)
  subheading (medium separation)
    setting row (compact native rhythm)
      dependent setting (indented and compact)
        note/status (smallest separation)
```

## Markup pattern

```xml
<vbox class="main-section citationtracker-preferences">
  <groupbox aria-labelledby="feature-title">
    <label>
      <html:h2 id="feature-title" data-l10n-id="..."></html:h2>
    </label>
    <vbox class="indented-pref">
      <!-- Native controls and compact rows -->
    </vbox>
  </groupbox>
</vbox>
```

Keep every searchable feature in its own top-level `groupbox`, as recommended
by Zotero. All visible strings must use Fluent localization in both `en-US` and
`zh-CN`.

## CSS policy

- Prefer Zotero's inherited typography, control sizing, margins, colors, focus
  states, disabled states, and platform behavior.
- Do not replace a native `menulist` with an HTML `select` or force compact
  choices to `width: 100%`. Let Zotero and the operating system render their
  shape, size, typography, and alignment.
- Use XUL `checkbox native="true"` and XUL `button` for ordinary preference
  controls. Use their `command` event and Fluent `.label` attribute. Do not set
  custom button height, padding, border, radius, or disabled opacity.
- Represent an exactly-one choice with a horizontal XUL `radiogroup`, as Zotero
  does for Color Scheme. Do not simulate an exclusive choice with checkboxes.
  Show only the dependent settings for the selected radio option. Citation and
  sync frequency rows align with their mode rows because the dynamic visibility
  already communicates their dependency; do not add a second indentation cue.
- Keep HTML only where it provides a clear benefit, such as password inputs,
  long wrapping paths, structured diagnostics, and live status regions.
- Of the synchronization, keep together what belongs together (the user, 2026-12-27): below the
  fields all that concerns the account, then one row with the mode and Synchronize Now, then one
  line that says how it stands, with the sign of the main window's rail; only what needs the user
  has a color. Do not say with a word what the chosen mode says already.
- Show a note only where it applies to this computer and helps at that place. What is good to
  know once belongs in the setup guide.
- Present hosted connection fields as compact localized label/input rows with one
  edge for the fields, in Zotero's own `form-grid`, but with the labels at the
  leading edge like everything else in the pane, and with the edge of the fields that
  the OpenAlex key has (the user, 2026-12-27). Keep
  sign-in actions together and never persist the password.
- Place a connection-check action beside the field it validates when both fit in
  one compact row. Present connection result, quota, last-check time, and a
  conditional retry time as separate aligned status fields rather than one
  concatenated sentence.
- Use **Last citation check** for the scheduled citation pass so it cannot be
  confused with a connection health check. Do not repeat the Supabase signed-in
  state as body text when the stateful Sign In/Signed In button already conveys
  it; transient and failure feedback belongs in the adjacent live status region.
- Check Now and Synchronize Now stand in the row of their mode, right after the choice. Align other
  action buttons to the feature group's left content edge. Peer actions use the same native button
  markup and must not acquire different sizing.
- Custom CSS may align label/field columns, wrap long paths, format diagnostics,
  and express the smaller subheading/note levels described above.
- Never override top-level `groupbox` or `h2` typography and spacing without a
  documented reason and screenshots comparing the result with Zotero's own
  General and Sync panes.
- Avoid fixed heights. Keep the pane usable with translated strings, increased
  UI scaling, narrow windows, light mode, and dark mode.
- Do not introduce decorative separators, icons, cards, or nesting lines unless
  they convey information that whitespace, indentation, and disabled state
  cannot convey.

## Review checklist

After a settings change:

1. Run `npm run build` and `npm run lint:check`.
2. Install `.scaffold/build/citation-tracker.xpi` and compare the pane beside
   Zotero's General and Sync panes at the same window size.
3. Check that feature titles, subheadings, setting rows, dependent controls, and
   notes have visibly different spacing levels.
4. Check enabled and disabled states, keyboard focus, long project URLs, and
   wrapped English and Simplified Chinese strings.
5. Review light and dark modes and a narrow preferences window.
6. Confirm that no setting action changes Zotero item metadata, tags, notes, or
   collection names.
