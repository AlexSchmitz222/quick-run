# Quick Run – notes for Claude Code

The general rules for extensions (layout, build script, releases, language, shared files) are
in the user's global CLAUDE.md; this file only adds what is specific to Quick Run.

## Project-specific notes

- Quick Run keeps its own popup shortcut (`popup-shortcut`, Alt+Space, freeing GNOME's
  window-menu binding while active). Other shortcuts live in Quick Actions.
- Actions for other extensions (since 2.1.0): `core/actions.js` lists them (`open-popup`,
  `web-search`, `run-command`, `emoji` – the last three type the configured prefix and only
  exist while their feature is on); `gnome/actions.js` exports
  `io.github.alexschmitz222.Actions1` as provider `QuickRun` on
  `/io/github/alexschmitz222/Actions/QuickRun` (contract: quick-actions' `HACKING.md`
  "Actions1"; the same generic file is used in all extensions). `QuickRunPopup.open(text,
  {typed: true})` puts the cursor behind a typed prefix instead of selecting it. No direct JS
  coupling to Quick Actions.
- `tests/gnome/files.js` runs against the real LocalSearch index; checks there must not
  depend on what LocalSearch happens to index (the git-repo check is only reported).
- Header row (name left, gear right) and the logo follow the global CLAUDE.md ("Kopfzeile mit
  Einstellungen-Knopf", "Logo"): `gnome/settingsButton.js` is the same file in all of the
  author's extensions (only the SPDX line differs) but not a synced shared file – change it
  in all of them at once. Logo source: `docs/logo.svg` (Material Design Icons, Apache-2.0).
- The icons in `extension/icons/` are Material Design Icons (Pictogrammers, Apache-2.0) or
  drawn in their style; generated with an SVG header naming the source – keep it that way.
- All own icons, including former GNOME theme symbols, are bundled MDI files
  (`extension/icons/<prefix>-<name>-symbolic.svg`), resolved by `gnome/icons.js`; the
  preferences use the shared frame `gnome/prefsCommon.js` (header with logo, name and
  version; "General" first; language last). Both are shared files – see the global
  CLAUDE.md "Einstellungsfenster". Since 2.3.0.
