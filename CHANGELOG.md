# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.3.3] - 2026-12-05

### Fixed

- Numbers: `1.000,5 kg in g` and `1,000.5 m in km` read thousands separators correctly (the
  unit converter only looked at the first separator).
- Functions take their arguments by count: `sqrt(2,25)` is 1,5 (German decimal comma),
  `sin(1,5)` too, and too many arguments are an error instead of being dropped. Names like
  `constructor(5)` are no longer looked up on the object prototype.
- Units: a mixed-case guess starting with m/M (`mJ`, `Mb`, `mPa`) is no longer taken for the
  mega unit.
- Changing the language updates the "Files & folders" header in the overview at once.
- File search no longer breaks on names with a tab or newline.
- When the emoji cache cannot be built, it is not tried again on every key press.
- The emoji test prints English.

## [2.3.2] - 2026-12-05

### Fixed

- The calculator no longer multiplies two numbers silently: `1.000.000` gave 0 and `2 3` gave
  6. Two numbers in a row are now an error.
- With bilingual GNOME app search on and "System commands in the GNOME search too" off,
  Power Off, Restart and the other system actions no longer show twice in the overview.
- `> command &` and `> command # note` in the terminal work: the "press any key" part is on
  its own line.
- `tests/gnome/files.js` no longer fails without a session bus or when the folder is not in
  the LocalSearch index (it only reports that).

## [2.3.1] - 2026-12-05

### Fixed

- Shared preferences frame: the icons folder is added to GTK's icon theme only once per
  preferences process, the language choice disconnects from the settings when the window
  closes, and a stored language that is not bundled stays visible instead of being reset.
- Icons that are not bundled fall back to the theme's generic icons again.

## [2.3.0] - 2026-12-05

### Changed

- All icons the extension shows itself – including those that came from GNOME's icon theme
  before (gear, playback, power, folders, …) – are Material Design Icons by Pictogrammers, bundled
  in `extension/icons/`, so they look the same on every desktop theme. App and file icons
  stay the theme's.
- The preferences are built like those of the author's other extensions: the page, now
  called "General", starts with the logo and the name and version of the extension; the
  language setting moved from "Display" into its own group at the end.

## [2.2.1] - 2026-12-04

### Changed

- The Quick Run icon is redrawn from Material Design Icons (Pictogrammers) – a magnifier with
  a lightning bolt, as before, in the style of the author's other extensions.

## [2.2.0] - 2026-12-04

### Added

- The popup starts with a header: "Quick Run" on the left, the settings button (gear) on the
  right – the same in all of the author's extensions.
- Logo (`docs/logo.svg`) from Material Design Icons by Pictogrammers.

## [2.1.0] - 2026-12-04

### Added

- Actions for other extensions over D-Bus (`io.github.alexschmitz222.Actions1`, provider
  `QuickRun`), e.g. for keyboard shortcuts in Quick Actions: show Quick Run, and open it with
  the web search, shell or emoji prefix already typed (cursor behind the prefix).

### Changed

- The gjs file-index test only reports whether LocalSearch lists a git repository folder
  (that depends on the index, not on Quick Run) and prints English labels.

## [2.0.0] - 2026-12-02

### Changed

- **New UUID `quick-run@alexschmitz222.github.io`** (was `quickrun@…`), settings schema
  `org.gnome.shell.extensions.quick-run` and emoji cache `~/.cache/quick-run/`. For GNOME
  this is a new extension: `tools/build.sh install` takes over the settings and the enabled
  state of an installed 1.x and removes it; see the README for a manual update from a ZIP.
- Versions follow Semantic Versioning (`version-name` in `metadata.json`).
- The preferences window content moved to `extension/gnome/prefsUi.js`, so it can be
  tested without GNOME Shell.
- `tools/build.sh` gained the modes `test` and `install`; packages are built in `dist/`
  and checked for missing or unexpected files. `tools/test.sh` is gone.
- Errors are logged with `console.error()`.

### Fixed

- The gjs tests reported failures but still exited successfully.

## [1.0.0] - 2026-12-01

First release (`"version": 1`).

### Added

- PowerToys-Run-style launcher for GNOME Shell 50: calculator and equation solver, unit
  conversion, Base64, apps, system commands, shell commands (`>`), web search (`?`), help.
- Its own popup (Alt+Space) and/or sections in the GNOME search; bilingual app grid
  (English and German); files and folders via LocalSearch, git repositories.
- Music control over MPRIS and Spotify search; option to hide other extensions' results.
- Desktop-neutral core (`core/`) separated from the GNOME frontend (`gnome/`).

[2.1.0]: https://github.com/AlexSchmitz222/quick-run/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/AlexSchmitz222/quick-run/compare/v1.0.0...v2.0.0
[1.0.0]: https://github.com/AlexSchmitz222/quick-run/releases/tag/v1.0.0
