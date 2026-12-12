#!/bin/bash
#
# Build the Grail payload that ships inside the .vsix.
#
# GemDB bundles Grail rather than cloning it at install time so that a new
# developer needs no C toolchain, no Python headers, and no network access
# beyond the engine download. The Grail commit it bundles is pinned in
# vendor-pins.sh rather than tracked from upstream's default branch, so
# bumping it is a deliberate, reviewable change -- see vendor-pins.sh for why.
#
# The prebuilt shim is specific to BOTH the platform and the engine version it
# was compiled against, so a full release runs this on each supported platform
# and merges the resulting grail/prebuilt/<platform>/ directories. Running it
# on one machine produces a .vsix that works only on that platform.
#
# Usage:
#   scripts/bundle-grail.sh                     # clone the pinned commit
#   GRAIL_SRC=/path/to/Grail scripts/bundle-grail.sh   # use a local checkout
#
# Environment:
#   GRAIL_SRC   existing Grail checkout to bundle from (default: fresh clone)
#   GRAIL_REF   git ref to bundle when cloning -- a branch, a tag, or a full
#               40-character commit sha (default: PINNED_GRAIL_REF in
#               vendor-pins.sh)
#   GEMSTONE    engine to build the shim against (default: the pinned version
#               under the GemDB root path)
#
set -euo pipefail

REPO_ROOT=$(cd "$(dirname "$0")/.." && pwd)
DEST="$REPO_ROOT/grail"
GRAIL_URL="https://github.com/GemTalk/Grail.git"

# The upstream commit this payload is built from, absent an override --
# PINNED_GRAIL_REF, defined in vendor-pins.sh.
[ -f "$REPO_ROOT/vendor-pins.sh" ] || { echo "ERROR: vendor-pins.sh not found at repo root" >&2; exit 1; }
# shellcheck source=/dev/null
. "$REPO_ROOT/vendor-pins.sh"

# Keep this in step with PINNED_ENGINE_VERSION in src/config.ts. The shim links
# against $GEMSTONE/lib/gciualib.o, so it is only valid for the version it was
# built against -- bundling a shim built against a different engine than the one
# GemDB downloads produces a database that installs and then fails at import.
PINNED_ENGINE_VERSION=$(sed -n "s/^export const PINNED_ENGINE_VERSION = '\\(.*\\)';$/\\1/p" \
    "$REPO_ROOT/src/config.ts")
if [ -z "$PINNED_ENGINE_VERSION" ]; then
    echo "ERROR: could not read PINNED_ENGINE_VERSION from src/config.ts" >&2
    exit 1
fi

case "$(uname -s)" in
    Darwin)
        # arm64 only: no 4.0 engine is published for Intel macOS, so there is
        # nothing to build a shim against even where a machine exists.
        SHARED_EXT=dylib
        if [ "$(uname -m)" != "arm64" ]; then
            echo "ERROR: Intel macOS is not supported -- no engine is published for it." >&2
            exit 1
        fi
        PLATFORM_KEY=arm64.Darwin
        ;;
    Linux)
        SHARED_EXT=so
        [ "$(uname -m)" = "aarch64" ] && PLATFORM_KEY=arm64.Linux || PLATFORM_KEY=x86_64.Linux
        ;;
    *)
        echo "ERROR: unsupported platform $(uname -s)" >&2
        exit 1
        ;;
esac

GEMSTONE="${GEMSTONE:-$HOME/GemDB/GemStone64Bit${PINNED_ENGINE_VERSION}-${PLATFORM_KEY}}"
if [ ! -d "$GEMSTONE" ]; then
    echo "ERROR: no engine at $GEMSTONE." >&2
    echo "  Install GemDB once (which downloads it), or set GEMSTONE explicitly." >&2
    exit 1
fi
# The full version, not a three-part prefix: the pin is `4.0.0.a8`, and a
# `[0-9]+\.[0-9]+\.[0-9]+` match answers `4.0.0`, which then never equals the
# pin and fails every build. Line 2 of version.txt begins with exactly the
# string that names the product directory and the GCI library.
ACTUAL_VERSION=$(awk 'NR==2 {print $1}' "$GEMSTONE/version.txt" 2>/dev/null || true)
if [ "$ACTUAL_VERSION" != "$PINNED_ENGINE_VERSION" ]; then
    echo "ERROR: \$GEMSTONE is version $ACTUAL_VERSION but GemDB pins $PINNED_ENGINE_VERSION." >&2
    echo "  A shim built against the wrong engine fails at run time, not install time." >&2
    exit 1
fi

# ---------------------------------------------------------------------------
# Obtain the Grail sources.
# ---------------------------------------------------------------------------
WORKDIR=""
# `return 0` because this is the EXIT trap, so its status becomes the script's.
# On the GRAIL_SRC path WORKDIR stays empty, the test is false, and the trap
# handed back 1 from a build that had in fact succeeded.
cleanup() { [ -n "$WORKDIR" ] && rm -rf "$WORKDIR"; return 0; }
trap cleanup EXIT

if [ -n "${GRAIL_SRC:-}" ]; then
    SRC=$(cd "$GRAIL_SRC" && pwd)
    echo "Bundling Grail from local checkout: $SRC"
else
    WORKDIR=$(mktemp -d)
    SRC="$WORKDIR/Grail"
    REF="${GRAIL_REF:-$PINNED_GRAIL_REF}"
    echo "Cloning Grail from $GRAIL_URL at $REF"
    # `git clone --branch` takes a branch or a tag but NOT a bare commit sha,
    # so a sha needs the long form: an empty repository, then a shallow fetch
    # of that one commit, which GitHub serves directly for any reachable sha.
    # This is a fresh build directory, never an existing clone, so the shallow
    # fetch grafts nothing anyone will keep.
    if [[ $REF =~ ^[0-9a-f]{40}$ ]]; then
        git init --quiet "$SRC"
        git -C "$SRC" remote add origin "$GRAIL_URL"
        git -C "$SRC" fetch --depth 1 --quiet origin "$REF"
        git -C "$SRC" checkout --quiet FETCH_HEAD
        # A pin that silently resolved to something else would defeat the
        # point of pinning, so say so rather than bundling the surprise.
        ACTUAL=$(git -C "$SRC" rev-parse HEAD)
        if [ "$ACTUAL" != "$REF" ]; then
            echo "ERROR: asked for Grail $REF but got $ACTUAL." >&2
            exit 1
        fi
    else
        git clone --depth 1 --branch "$REF" "$GRAIL_URL" "$SRC"
    fi
fi

GRAIL_COMMIT=$(git -C "$SRC" rev-parse --short HEAD 2>/dev/null || echo unknown)
GRAIL_DESCRIBE=$(git -C "$SRC" describe --tags --always --dirty 2>/dev/null || echo unknown)
echo "Grail commit: $GRAIL_COMMIT ($GRAIL_DESCRIBE)"

# ---------------------------------------------------------------------------
# Verify the scripts GemDB's installer drives are actually there.
# ---------------------------------------------------------------------------
# resources/install-grail.sh names these directly. If Grail reorganizes, that
# has to fail here -- at package time, where someone is watching -- rather than
# on a new developer's first run.
REQUIRED=(
    install_base.sh
    scripts/install_rowan.gs
    rowan/specs/Grail.ston
    rowan/project.ston
    scripts/check_base_installed.gs
    scripts/deployGemdb.gs
    scripts/deployUnicodedata.gs
    scripts/redeployModules.gs
    scripts/set_base_marker.gs
    scripts/setUnicodeMode.sh
    scripts/grail.tpz
    scripts/upgrade_engine.sh
    src/c/shim/Makefile
    src/python
)
for item in "${REQUIRED[@]}"; do
    if [ ! -e "$SRC/$item" ]; then
        echo "ERROR: Grail no longer provides $item -- GemDB's installer needs it." >&2
        exit 1
    fi
done

# The engine upgrade needs GemStone's kernel upgrade script for the pinned
# engine. No 4.0 alpha ships one, so until a product does, Grail carries a copy
# per version (scripts/upgrade/<version>/); upgrade_engine.sh prefers the
# product's. Without either, every upgrade offered to a user would fail at its
# first step, after the bundle had built cleanly -- so it fails here instead.
if [ ! -f "$GEMSTONE/upgrade/upgradeImage.topaz" ] &&
    [ ! -f "$SRC/scripts/upgrade/$PINNED_ENGINE_VERSION/upgradeImage.topaz" ]; then
    echo "ERROR: engine $PINNED_ENGINE_VERSION ships no upgrade/upgradeImage.topaz and Grail" >&2
    echo "  carries none in scripts/upgrade/$PINNED_ENGINE_VERSION/ -- the engine upgrade needs one." >&2
    exit 1
fi

# ---------------------------------------------------------------------------
# Build the CPython shim against the pinned engine.
# ---------------------------------------------------------------------------
echo "Building the CPython shim for $PLATFORM_KEY against engine $PINNED_ENGINE_VERSION"
make -C "$SRC/src/c/shim" clean all GEMSTONE="$GEMSTONE"
SHIM="$SRC/src/c/shim/libcpython_ua.$SHARED_EXT"
[ -f "$SHIM" ] || { echo "ERROR: shim build produced no $SHIM" >&2; exit 1; }

# ---------------------------------------------------------------------------
# Assemble the payload.
# ---------------------------------------------------------------------------
# Existing prebuilt shims for OTHER platforms are preserved, so a release can
# be assembled by running this script on each platform against the same
# working tree.
echo "Assembling $DEST"
PRESERVED=""
if [ -d "$DEST/prebuilt" ]; then
    PRESERVED=$(mktemp -d)
    cp -R "$DEST/prebuilt/." "$PRESERVED/"
fi
rm -rf "$DEST"
mkdir -p "$DEST"

# All of src/, plus the scripts the installer and REPL drive.
#
# src/ is copied WHOLESALE rather than as a hand-picked list of subdirectories.
# An earlier version named src/smalltalk and src/python explicitly and silently
# omitted src/weakref, which install.gs files in -- the install then ran for
# minutes before dying on a missing file. Grail decides what its source tree
# contains; this script's job is to carry it, not to curate it.
#
# src/c is the exception, and only because it is genuinely replaced: the shim
# built from it is staged into prebuilt/ above, so shipping the C sources would
# add weight nothing reads. Docs, benchmarks, and tests are simply not copied.
cp -R "$SRC/src" "$DEST/src"
rm -rf "$DEST/src/c"
cp -R "$SRC/scripts" "$DEST/scripts"
# Grail is a Rowan project: rowan/ holds the project, load spec and component
# that scripts/install_rowan.gs loads, with the packages in src/ (Tonel).
cp -R "$SRC/rowan" "$DEST/rowan"
# install_base.sh is at Grail's top level, and GemDB's installer shells out to
# it for the once-per-extent SystemUser steps -- so it has to travel with the
# payload like the scripts/ directory does.
for item in install_base.sh LICENSE README.md; do
    [ -e "$SRC/$item" ] && cp "$SRC/$item" "$DEST/$item"
done
find "$DEST" \( -name '*.o' -o -name '*.out' -o -name '__pycache__' \) -exec rm -rf {} + 2>/dev/null || true

# ---------------------------------------------------------------------------
# Verify every package the Rowan load names is actually in the payload.
# ---------------------------------------------------------------------------
# Rowan loads the packages its components list, from src/ in Tonel form, and
# runs each component's pre-/post-load doits -- so a package or doit missing
# from the payload is not caught until the install is already running against
# a live database. Checking the component files' own lists here turns that into
# a packaging error, where someone is watching. (Before Grail became a Rowan
# project this scanned install.gs's `input` lines instead.)
echo "Checking that every Rowan package and doit is present"
CHECKED=0
MISSING=0
for component in "$DEST"/rowan/components/*.ston; do
    while IFS= read -r package; do
        CHECKED=$((CHECKED + 1))
        if [ ! -f "$DEST/src/$package/package.st" ]; then
            echo "  MISSING package: src/$package" >&2
            MISSING=$((MISSING + 1))
        fi
    done < <(awk '/#packageNames/,/\]/' "$component" | grep -oE "'[A-Za-z0-9-]+'" | tr -d "'")
    while IFS= read -r doit; do
        if [ ! -f "$DEST/rowan/components/$doit.st" ]; then
            echo "  MISSING doit: rowan/components/$doit.st" >&2
            MISSING=$((MISSING + 1))
        fi
    done < <(sed -nE "s/.*#(pre|post)loadDoitName : '([^']+)'.*/\\2/p" "$component")
done

if [ "$MISSING" -ne 0 ]; then
    echo "ERROR: $MISSING package(s) or doit(s) the Rowan load names are not in the payload." >&2
    echo "  Grail's source tree has changed shape; adjust the copy step above." >&2
    exit 1
fi
# A scan that silently matches nothing is worse than no scan: it reports success
# for a payload it never looked at.
if [ "$CHECKED" -lt 10 ]; then
    echo "ERROR: only $CHECKED Rowan packages found; Grail loads a dozen." >&2
    echo "  The scan above is not matching -- fix it rather than trusting this build." >&2
    exit 1
fi
echo "  $CHECKED Rowan packages, all present"

mkdir -p "$DEST/prebuilt/$PLATFORM_KEY"
[ -n "$PRESERVED" ] && cp -R "$PRESERVED/." "$DEST/prebuilt/"
cp "$SHIM" "$DEST/prebuilt/$PLATFORM_KEY/"
[ -n "$PRESERVED" ] && rm -rf "$PRESERVED"

# The stamp is what GemDB compares to decide whether a staged Grail is current.
# It names the engine too: a shim built against another engine is not
# interchangeable, so an engine change must force a restage.
cat > "$DEST/GRAIL_VERSION" <<EOF
grail=$GRAIL_DESCRIBE
commit=$GRAIL_COMMIT
engine=$PINNED_ENGINE_VERSION
EOF

echo
echo "Bundled Grail $GRAIL_DESCRIBE with a $PLATFORM_KEY shim for engine $PINNED_ENGINE_VERSION."
echo "Prebuilt shims now present:"
ls -1 "$DEST/prebuilt"
