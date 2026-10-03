#!/usr/bin/env bash
set -euo pipefail
export NO_DNA=1
if [[ -n "${1:-}" && "${1:-}" != "--test" ]]; then echo "Unknown argument: $1" >&2; exit 1; fi
repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$repo_root/scripts/solana/toolchain.env"
[[ "$(anchor --version | awk '{print $2}')" == "$ANCHOR_CLI_VERSION" ]] || { echo 'Anchor version mismatch' >&2; exit 1; }
[[ "$(solana --version | awk '{print $2}')" == "$SOLANA_CLI_VERSION" ]] || { echo 'Solana version mismatch' >&2; exit 1; }
[[ "$(rustc --version | awk '{print $2}')" == "$RUST_VERSION" ]] || { echo 'Rust version mismatch' >&2; exit 1; }
[[ "$(cargo build-sbf --version | awk '/platform-tools/{print $2}' | sed 's/^v//')" == "$PLATFORM_TOOLS_VERSION" ]] || { echo 'Platform tools version mismatch' >&2; exit 1; }
# SBF's objcopy cannot set ELF permissions on Windows mounts. Always build on Linux.
# Source stays in the shared repository; the Linux workspace is a reproducible build cache.
build_root="${XDG_CACHE_HOME:-$HOME/.cache}/askhuman-escrow-workspace"
mkdir -p "$build_root/programs/askhuman_escrow" "$repo_root/target/deploy" "$repo_root/target/idl"
cp "$repo_root/Cargo.toml" "$repo_root/Cargo.lock" "$repo_root/Anchor.toml" "$build_root/"
cp "$repo_root/programs/askhuman_escrow/Cargo.toml" "$build_root/programs/askhuman_escrow/"
cp -R "$repo_root/programs/askhuman_escrow/src" "$repo_root/programs/askhuman_escrow/tests" "$build_root/programs/askhuman_escrow/"
cd "$build_root"
anchor build --ignore-keys --no-idl -- -- --locked
anchor idl build -o target/idl/askhuman_escrow.json
cp target/deploy/askhuman_escrow.so "$repo_root/target/deploy/"
cp target/idl/askhuman_escrow.json "$repo_root/target/idl/"
if [[ "${1:-}" == "--test" ]]; then
  cargo test --locked -p askhuman-escrow
  cp target/escrow-test-receipts.json "$repo_root/target/"
elif [[ -n "${1:-}" ]]; then
  echo "Unknown argument: $1" >&2
  exit 1
fi
