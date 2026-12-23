#!/usr/bin/env bash
# Compila el instalador .dmg de Rayuela Editor para macOS.
#
# Uso:
#   ./scripts/build-desktop-dmg.sh              # arm64
#   ./scripts/build-desktop-dmg.sh universal    # arm64 + Intel
#
# Requisitos: Xcode CLI tools, Rust y Node. Para `universal` hace falta
# `rustup target add x86_64-apple-darwin` (el script lo agrega si falta).
#
# El .dmg sale SIN FIRMAR: en la máquina destino Gatekeeper pide
# botón derecho → Abrir la primera vez (o `xattr -dr com.apple.quarantine <app>`).

set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ARCH="${1:-arm64}"

case "$ARCH" in
    arm64)
        TAURI_TARGET=""
        OUT_DIR="$ROOT/clients/desktop/src-tauri/target/release/bundle/dmg"
        ;;
    universal)
        rustup target list --installed | grep -q '^x86_64-apple-darwin$' \
            || { echo "── agregando target x86_64-apple-darwin"; rustup target add x86_64-apple-darwin; }
        TAURI_TARGET="--target universal-apple-darwin"
        OUT_DIR="$ROOT/clients/desktop/src-tauri/target/universal-apple-darwin/release/bundle/dmg"
        ;;
    *)
        echo "arch inválida: $ARCH (usá: arm64 | universal)" >&2
        exit 1
        ;;
esac

echo "── Build Rayuela Editor ($ARCH)"
cd "$ROOT/clients/desktop"
npx tauri build $TAURI_TARGET --bundles dmg

echo ""
echo "── Listo. Bundle en:"
ls -lh "$OUT_DIR"/*.dmg
