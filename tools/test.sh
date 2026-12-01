#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
#
# Runs every test: the desktop-neutral core under node, the GNOME adapter under gjs.
set -euo pipefail
REPO=$(cd "$(dirname "$0")/.." && pwd)
cd "$REPO"

echo "== core (node)"
node --test tests/core/

echo "== GNOME adapter (gjs)"
gjs -m tests/gnome/emoji.js | tail -1
gjs -m tests/gnome/files.js | tail -1
# own session bus, so real media players are not touched
env -i HOME="$HOME" PATH=/usr/bin:/bin dbus-run-session -- gjs -m tests/gnome/media.js 2>/dev/null | tail -1
