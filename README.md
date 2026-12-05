<img src="docs/logo.svg" alt="" width="96" align="right">

# Quick Run

A launcher for GNOME Shell in the spirit of PowerToys Run: one small search box that
calculates, solves equations, converts units, finds apps, files, folders and emoji, runs
shell commands and searches the web – as its own popup (<kbd>Alt</kbd>+<kbd>Space</kbd>),
inside the normal GNOME search, or both.

Searching works in **English and German** at the same time, whatever the system or UI
language: `shutdown` and `ausschalten`, `settings` and `einstellungen`, `:fire` and
`:feuer` all find the same thing.

## Features

- **Calculator** – `2^10*3`, `sqrt(2)`, `sin(30°)`, `3,5*2`, `200+15%`, `5!`, `ggt(12,18)`
- **Equations** with one unknown – `2x+3=11`, `x^2=9`, `2^x=1024` (real solutions)
- **Number bases** – `255 in hex`, `0b1010 in dec`
- **Units** – `5 km in mi`, `100 °F to °C`, `3,5 GiB nach MB`, `100 km/h in mph`
  (length, mass, time, volume, area, speed, data, energy, power, pressure, angle, …)
- **Base64** – `b64 text` encodes, `b64d …` decodes, Base64 strings are detected
- **Emoji** – `:fire`, `:daumen hoch`, `:thumbs_up`; `:` alone shows recently used ones;
  copy or insert directly into the focused window
- **Apps** – by name and keywords in English and German
- **System commands** – lock, suspend, log out, restart, power off
- **Files and folders** – via the GNOME search index (LocalSearch) plus a quick folder
  scan that also finds git repositories; `~/Doc` or `/usr/share` browses a path
- **Music** – `play`, `pause`, `next`/`weiter`, `zurück`, `musik` control every running
  MPRIS player (Spotify, Firefox, Rhythmbox, VLC, …); `sp daft punk` searches in Spotify
- **Shell commands** – `> htop` runs in a terminal or in the background
- **Web** – `? search terms` or an address like `github.com`
- **Literal search** – `"2+2"` turns off all interpretation
- **Help** – `hilfe`, `help` or `??` lists everything with examples
- **GNOME search integration** – own sections for answers (up to 10 rows), emoji (grid)
  and files; GNOME's app grid also finds apps by their German and English names, even when
  the shell runs in another language (names are read from the language packs)
- **GNOME's own results** – switch off GNOME's search providers that Quick Run already
  covers, and hide search results that other extensions add (e.g. Ubuntu's web search)
- **Shortcuts from [Quick Actions](https://github.com/AlexSchmitz222/quick-actions)**: show Quick Run or open it straight in web search, shell
  or emoji mode – e.g. on keys of your own next to Alt+Space
- **Translations**: English, German – follows the system language or can be set per extension

## Installation

Requirements: GNOME Shell 50, Python 3, `glib-compile-schemas` (package `libglib2.0-bin`
or similar). Optional: LocalSearch (`localsearch`, `tinysparql`) for the file index – it
is part of a standard GNOME installation; without it Quick Run falls back to `find`.

### From a release ZIP (recommended)

Ready-built releases are in [`releases/`](releases/). Install the newest one:

```sh
gnome-extensions install --force releases/quick-run@alexschmitz222.github.io-v<version>.shell-extension.zip
```

On Wayland, GNOME only picks up new extensions after logging out and in again. Then:

```sh
gnome-extensions enable quick-run@alexschmitz222.github.io
```

To update, install the newer ZIP the same way and log out and in.

**Coming from 1.x (`quickrun@alexschmitz222.github.io`).** Version 2.0.0 has a new UUID,
so GNOME treats it as a new extension. `tools/build.sh install` takes care of everything.
When installing the ZIP by hand, first carry over the settings and remove the old one:

```sh
gnome-extensions disable quickrun@alexschmitz222.github.io
dconf dump /org/gnome/shell/extensions/quickrun/ | grep -v '^freed-wm-bindings=' \
    | dconf load /org/gnome/shell/extensions/quick-run/
gnome-extensions uninstall quickrun@alexschmitz222.github.io
dconf reset -f /org/gnome/shell/extensions/quickrun/
```

### From source (development)

```sh
git clone https://github.com/AlexSchmitz222/quick-run.git
cd quick-run
tools/build.sh
ln -s "$PWD/extension" ~/.local/share/gnome-shell/extensions/quick-run@alexschmitz222.github.io
```

`tools/build.sh` compiles the settings schema and the translations in place. After
updating (`git pull`), run it again and log out and in.

To install the current source as a proper package instead (tests run first, a development
symlink is replaced), run `tools/build.sh install`.

## Usage

Press <kbd>Alt</kbd>+<kbd>Space</kbd> (configurable) or just type in the GNOME search. The gear in
the popup's header opens the preferences.

| Input | Result |
|---|---|
| `2^10*3` · `sqrt(2)` · `15% * 80` | calculation |
| `2x+3=11` · `x^2-2x+1=0` | equation solved for the unknown |
| `5 km in mi` · `100 °F to °C` | unit conversion |
| `255 in hex` | number base |
| `b64 Hallo` · `b64d SGFsbG8=` · `SGFsbG8gV2VsdA==` | Base64 |
| `:fire` · `:daumen hoch` · `:` | emoji (recently used) |
| `firefox` · `einstellungen` | apps |
| `musik` · `weiter` · `pause` | control the running media player |
| `sp daft punk` | search in Spotify |
| `shutdown` · `sperren` | system commands |
| `datei rechnung` · `file invoice` | files only |
| `ordner projekte` · `folder projects` | folders only |
| `~/Doc` · `/usr/sh` | browse a path |
| `> htop` | shell command |
| `? gnome extensions` · `github.com` | web |
| `"exact text"` | literal search |
| `hilfe` · `help` · `??` | list of everything |

Keys in the popup:

| Key | Action |
|---|---|
| <kbd>Enter</kbd> | run / open / copy the result |
| <kbd>Ctrl</kbd>+<kbd>Enter</kbd> | show a file in its folder |
| <kbd>Tab</kbd> | complete a path (`~/Doc` → `~/Documents/`), otherwise next result |
| <kbd>↑</kbd> <kbd>↓</kbd> | select |
| <kbd>Ctrl</kbd>+<kbd>C</kbd> | copy the result (or file path) |
| <kbd>Esc</kbd> | close |

### Settings

- **Show Quick Run in**: popup, GNOME search, or both
- **Shortcut** for the popup, prefixes for shell (`>`), web (`?`) and emoji (`:`)
- **Features** can be switched off one by one
- **Files**: with or without prefix in the popup / GNOME search, hidden and technical
  folders (dot folders, snap data, `node_modules`, caches) on or off
- **GNOME's own search results**: one switch per installed search provider (these are
  GNOME system settings – the same as *Settings → Search* – and stay as set when Quick Run
  is disabled) and a switch for GNOME's built-in app results
- **Search engine**: DuckDuckGo, Google, Startpage, Ecosia, Bing or a custom URL

## Data and privacy

Everything stays local. Quick Run sends nothing anywhere by itself; only a web search or
URL you choose opens in your browser. It writes:

- its settings to dconf (`/org/gnome/shell/extensions/quick-run/`), including the list of
  recently used emoji
- an emoji cache to `~/.cache/quick-run/` (built from ibus' emoji dictionaries)

File search only reads the GNOME search index and the file system.

## Known limitations

- **GNOME Shell 50** only (tested on 50.1, Wayland).
- **Alt+Space** is GNOME's window-menu shortcut. While the popup is active Quick Run
  removes it there and restores it on disable (also after a shell crash, on the next start).
- **Equations** are solved numerically: real solutions roughly within ±10⁷; for periodic
  functions like `sin(x)=0` the solutions closest to zero are shown.
- **LocalSearch skips folders containing `.git`**. Quick Run therefore scans folders up to
  depth 4 below your home directory in addition; files inside git repositories are not
  found unless you browse to them with `~/…`.
- **Bilingual app search in GNOME's app grid** extends GNOME's built-in app provider while
  Quick Run is enabled (GNOME offers no hook for this). German app names come from the
  `.desktop` files or, on Ubuntu, from the language packs (`language-pack-gnome-de`).
- **Search results of other extensions** (on Ubuntu: *Web Search Provider*, *Snapd Search
  Provider*) can be hidden in the preferences once Quick Run has seen the extension running;
  hiding silences the provider while Quick Run runs, the extension itself stays enabled.
- **Spotify search** opens the Spotify app (`spotify:search:` links) or, without the app,
  the web player. Searching the catalog inside Quick Run would need Spotify's web API.
- **Inserting emoji** presses <kbd>Ctrl</kbd>+<kbd>V</kbd> (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd>
  in terminals) via a virtual keyboard; apps with other paste shortcuts get nothing pasted,
  the emoji is still in the clipboard.
- **Emoji names** come from ibus (`/usr/share/ibus/dicts/emoji-{en,de}.dict`); without
  them emoji search is unavailable.

## Translating

Source strings are English. Translations live in `po/`:

```sh
tools/i18n.py update            # refresh po/*.pot and merge into po/*.po
cp po/*.pot po/fr.po            # start a new language, then fill in the msgstr lines
tools/i18n.py check             # list missing translations
tools/build.sh                  # compile into extension/locale/
```

`tools/i18n.py` uses `xgettext`/`msgmerge`/`msgfmt` when installed and falls back to a
small built-in implementation otherwise. New languages automatically appear in the
language setting once compiled.

The language setting does not change GNOME's locale: for a language other than the system
one the extension reads its own compiled catalog. Searching always understands English and
German, independent of this setting.

## Development

Quick Run is split into a **desktop-neutral core** and a **GNOME frontend**, so the
logic can be reused for another desktop (e.g. a KDE Plasma KRunner plugin) by writing
only a new adapter and UI.

- `core/` – plain ES modules without `gi://` or `resource://` imports. They run under
  GJS and node. Everything the core needs from the desktop goes through one injected
  `platform` object; its contract is documented in [`core/platform.js`](extension/core/platform.js)
  (`missingMembers()` checks an adapter against it).
- `gnome/` – the GNOME Shell adapter (`platform.js`: Gio, Shell, St, Clutter) and the
  GNOME UI (popup, search sections, preferences helpers).

```
extension/
  extension.js          GNOME: enable/disable, shortcut, search sections, app-grid merge,
                        other extensions' providers
  prefs.js              GNOME: preferences entry point (content in gnome/prefsUi.js)
  core/                 desktop-neutral, node-testable
    engine.js           query → ranked results (routing, help, calculator, web, shell,
                        system commands, music, emoji, apps, files)
    platform.js         the adapter contract
    apps.js             bilingual app terms (.desktop + gettext catalogs) and ranking
    files.js            file/folder search: merging, filtering, ranking, path browsing
    emoji.js            emoji index and search (names merged from several languages)
    media.js            media commands (en/de), Spotify URIs
    calc.js units.js codec.js fileQuery.js moLookup.js i18n.js
  gnome/                GNOME Shell
    platform.js         the adapter: clipboard, paste, apps, files, emoji, media, system
    popup.js            the popup
    searchProvider.js   GNOME search sections
    mpris.js            MPRIS players over D-Bus (Gio)
    emojiDict.js        reads the ibus emoji dictionaries
    emojiCache.js       emoji JSON cache, built by emojiBuild.js in a background process
    language.js         language setting (system or override)
    prefsUi.js          preferences window (libadwaita)
  schemas/              GSettings schema
po/                     translations
tests/                  node --test: core modules and the engine with a fake adapter
                        (fakePlatform.mjs shows what a new frontend has to provide)
  gnome/                gjs: preferences, ibus dictionaries, LocalSearch index,
                        MPRIS with a fake player (fixtures/)
tools/
  build.sh              compile, test, pack, install and release (see below)
  i18n.py               extract, update, compile and check translations
```

**Build script** (`tools/build.sh`):

```sh
tools/build.sh           # compile schema and translations in place (symlinked dev install)
tools/build.sh test      # core tests (node), ESLint, translation check, gjs tests
tools/build.sh pack      # dist/<uuid>.shell-extension.zip, checked for missing or extra files
tools/build.sh install   # test + pack + install for this user (migrates from 1.x)
tools/build.sh release   # test + pack + releases/<uuid>-v<version>.shell-extension.zip
```

The tests need Node.js (development only): run `npm install` once. ESLint follows the
[GJS style guide](https://gjs.guide/guides/gjs/style-guide.html).

**Release**: raise `version-name` in `extension/metadata.json`, add a section to
`CHANGELOG.md`, run `tools/build.sh release` (it refuses to overwrite an existing release
and needs the CHANGELOG section), commit as `Release <version>` and tag `v<version>`.
Release packages are committed.

**Shell log**: `journalctl -f -o cat /usr/bin/gnome-shell`

## License

GPL-2.0-or-later, see [LICENSE](LICENSE).

The logo (`docs/logo.svg`) and the panel icon (`extension/icons/quick-run-symbolic.svg`) combine the icons "magnify" and "lightning-bolt" from [Material Design Icons](https://pictogrammers.com/library/mdi/) by Pictogrammers, Apache-2.0. The other icons in `extension/icons/` (gear, playback, power, folders, …) are Material Design Icons as well; each SVG names its source.
