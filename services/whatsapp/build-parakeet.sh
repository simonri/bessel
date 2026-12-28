#!/usr/bin/env bash
# Builds build/bessel-parakeet, which writes out voice messages: whisper.cpp's parakeet-cli at a fixed commit,
# as one file that needs nothing else and runs on any x86-64 processor with AVX2.
set -euo pipefail

VERSION=v1.9.6
COMMIT=96ec4d9823e9d0211944172da35f9f29134af990

out="$(cd "$(dirname "$0")" && pwd)/build"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$VERSION" https://github.com/ggml-org/whisper.cpp "$work/src"
test "$(git -C "$work/src" rev-parse HEAD)" = "$COMMIT"

cmake -S "$work/src" -B "$work/build" -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DCMAKE_EXE_LINKER_FLAGS=-static \
  -DGGML_NATIVE=OFF -DGGML_AVX=ON -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON -DGGML_BMI2=ON -DGGML_OPENMP=OFF \
  -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF >"$work/log" 2>&1 || { cat "$work/log"; exit 1; }
cmake --build "$work/build" --target parakeet-cli -j "$(nproc)" >"$work/log" 2>&1 || { tail -50 "$work/log"; exit 1; }

mkdir -p "$out"
install -m 755 -s "$work/build/bin/parakeet-cli" "$out/bessel-parakeet"
