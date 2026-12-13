#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p build
prefix="${WEB_LIBS:-$PWD/webnative/install}"
if [ ! -f "$prefix/lib/libraw.a" ];then
    bash webnative/build.sh "$PWD/third_party"
fi
em++ -O3 -std=c++17 -fexceptions -msimd128 -DUSE_JPEG -DUSE_JPEG8 -DLIBRAW_NOTHREADS \
    -I"$prefix/include" native/browser.cpp native/dng.cpp "$prefix/lib/libraw.a" "$prefix/lib/libjpeg.a" \
    --no-entry -sSTACK_SIZE=8388608 -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=2147483648 \
    -sMODULARIZE=1 -sEXPORT_NAME=initRaw -sENVIRONMENT=worker -sFILESYSTEM=1 \
    -sEXPORTED_FUNCTIONS='["_convertRaw","_lastError","_malloc","_free"]' \
    -sEXPORTED_RUNTIME_METHODS='["FS","UTF8ToString"]' -sDYNAMIC_EXECUTION=0 -o build/engine.js
python3 pack.py
