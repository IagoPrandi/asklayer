#!/usr/bin/env bash
set -euo pipefail

export NO_DNA=1
export CARGO_TARGET_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/askhuman-anchor-smoke-target"

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=toolchain.env
source "$script_dir/toolchain.env"

for command_name in rustc cargo solana spl-token cargo-build-sbf anchor; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Required command is missing: $command_name" >&2
    exit 1
  fi
done

actual_solana="$(solana --version | awk '{print $2}')"
actual_anchor="$(anchor --version | awk '{print $2}')"
actual_rust="$(rustc --version | awk '{print $2}')"
actual_platform_tools="$(cargo build-sbf --version | awk '/platform-tools/{print $2}' | sed 's/^v//')"

if [[ "$actual_solana" != "$SOLANA_CLI_VERSION" ]]; then
  echo "Solana CLI mismatch: expected $SOLANA_CLI_VERSION, received $actual_solana" >&2
  exit 1
fi
if [[ "$actual_anchor" != "$ANCHOR_CLI_VERSION" ]]; then
  echo "Anchor CLI mismatch: expected $ANCHOR_CLI_VERSION, received $actual_anchor" >&2
  exit 1
fi
if [[ "$actual_rust" != "$RUST_VERSION" ]]; then
  echo "Rust mismatch: expected $RUST_VERSION, received $actual_rust" >&2
  exit 1
fi
if [[ "$actual_platform_tools" != "$PLATFORM_TOOLS_VERSION" ]]; then
  echo "Platform tools mismatch: expected $PLATFORM_TOOLS_VERSION, received $actual_platform_tools" >&2
  exit 1
fi

smoke_root="$(mktemp -d "${TMPDIR:-/tmp}/askhuman-anchor-smoke.XXXXXX")"
cleanup() {
  case "$smoke_root" in
    "${TMPDIR:-/tmp}"/askhuman-anchor-smoke.*) rm -rf -- "$smoke_root" ;;
    *) echo "Refusing to remove unexpected smoke directory: $smoke_root" >&2 ;;
  esac
}
trap cleanup EXIT

cd "$smoke_root"
anchor init \
  --no-git \
  --no-install \
  --template single \
  --test-template rust \
  toolchain_smoke
cd toolchain_smoke
sed -i "s/anchor-lang = \"$ANCHOR_CLI_VERSION\"/anchor-lang = \"=$ANCHOR_CLI_VERSION\"/" \
  programs/toolchain_smoke/Cargo.toml
anchor build

printf '%s\n' \
  "Toolchain validation passed." \
  "Solana CLI: $actual_solana" \
  "Anchor CLI: $actual_anchor" \
  "Rust: $actual_rust" \
  "Platform tools: $actual_platform_tools" \
  "anchor build: passed"
