#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
#
# Builds the extension:
#   tools/build.sh          compile translations and schema in place (for a symlinked install)
#   tools/build.sh pack     additionally create build/<uuid>.shell-extension.zip
#   tools/build.sh release  additionally copy it to releases/<uuid>-v<version>.shell-extension.zip
set -euo pipefail

REPO=$(cd "$(dirname "$0")/.." && pwd)
EXT="$REPO/quickrun@alexschmitz222.github.io"
UUID=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['uuid'])" "$EXT/metadata.json")
SCHEMA=$(cd "$EXT/schemas" && ls ./*.gschema.xml | head -1)

python3 "$REPO/tools/i18n.py" compile
glib-compile-schemas --strict "$EXT/schemas"

if [ "${1:-}" = "pack" ] || [ "${1:-}" = "release" ]; then
    mkdir -p "$REPO/build"
    gnome-extensions pack "$EXT" --force --out-dir="$REPO/build" \
        --schema="schemas/${SCHEMA#./}" --extra-source=core --extra-source=gnome --extra-source=icons --extra-source=locale
    echo "build/$UUID.shell-extension.zip"
fi

if [ "${1:-}" = "release" ]; then
    VERSION=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['version'])" "$EXT/metadata.json")
    OUT="releases/$UUID-v$VERSION.shell-extension.zip"
    if [ -e "$REPO/$OUT" ] && [ "${2:-}" != "--force" ]; then
        echo "$OUT already exists: bump \"version\" in metadata.json (or pass --force)" >&2
        exit 1
    fi
    mkdir -p "$REPO/releases"
    cp "$REPO/build/$UUID.shell-extension.zip" "$REPO/$OUT"
    echo "$OUT"
fi
