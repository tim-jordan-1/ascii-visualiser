#!/bin/sh
# Copy the uv binary into vendor/bin for packaging. uv links only macOS system libraries, so the copy is portable.
set -e
cd "$(dirname "$0")/.."
mkdir -p vendor/bin
cp "$(readlink -f "$(command -v uv)")" vendor/bin/uv
chmod 755 vendor/bin/uv
vendor/bin/uv --version
