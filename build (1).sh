#!/usr/bin/env bash
# Build the browser's two static codec archives, without pthreads or a server.
# Dependencies on PATH: Emscripten (emcmake, em++, emar), CMake, Ninja, tar.
#   source /path/to/emsdk/emsdk_env.sh
#   bash webnative/build.sh [path/to/third_party]
# Supply JOBS=4 to limit concurrent compilation. The output is install/ beside
# this file unless WEBNATIVE_OUT specifies a different build root.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
sources="${1:-$here/../third_party}"
sources="$(cd "$sources" && pwd)"
mkdir -p "${WEBNATIVE_OUT:-$here}"
work="$(cd "${WEBNATIVE_OUT:-$here}" && pwd)"
prefix="$work/install"
jobs="${JOBS:-4}"
raw="$work/LibRaw-0.22.3"
jpeg="$work/libjpeg-turbo-3.2.1"
for tool in emcmake em++ emar cmake ninja tar; do
    command -v "$tool" >/dev/null || { echo "Missing $tool. Activate the Emscripten SDK and install CMake and Ninja." >&2; exit 1; }
done
for src in "$raw" "$jpeg"; do
    if [[ ! -d "$src" ]]; then
        tar -xzf "$sources/${src##*/}.tar.gz" -C "$work"
    fi
done

# Use LLVM's wasm32 vectorizer for both libraries. WITH_SIMD requests CPU-
# specific assembly and intrinsics in libjpeg-turbo, so disable that option.
flags="-O3 -DNDEBUG -fexceptions -msimd128"
emcmake cmake -S "$jpeg" -B "$work/build/jpeg" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release "-DCMAKE_C_FLAGS_RELEASE=$flags" \
    "-DCMAKE_INSTALL_PREFIX=$prefix" -DCMAKE_INSTALL_LIBDIR=lib \
    -DENABLE_SHARED=OFF -DENABLE_STATIC=ON -DWITH_TURBOJPEG=OFF \
    -DWITH_TOOLS=OFF -DWITH_TESTS=OFF -DWITH_SIMD=OFF
cmake --build "$work/build/jpeg" --parallel "$jobs" --target jpeg-static
cmake --install "$work/build/jpeg"

# Select upstream's non-threaded source set without probing the build host
# for OpenMP, LCMS, RawSpeed or a native (non-WASM) JPEG library.
mkdir -p "$work/build/raw-project"
cat > "$work/build/raw-project/CMakeLists.txt" <<'CMAKE'
cmake_minimum_required(VERSION 3.15)
project(browser_raw LANGUAGES CXX)
file(READ "${RAW_SOURCE}/Makefile.am" makefile)
string(REGEX MATCHALL "src/[A-Za-z_0-9/]+[.]cpp" sources "${makefile}")
list(REMOVE_DUPLICATES sources)
list(TRANSFORM sources PREPEND "${RAW_SOURCE}/")
add_library(raw STATIC ${sources})
target_compile_features(raw PRIVATE cxx_std_17)
target_compile_definitions(raw PRIVATE LIBRAW_NOTHREADS USE_JPEG USE_JPEG8)
target_include_directories(raw PRIVATE "${RAW_SOURCE}" "${CMAKE_INSTALL_PREFIX}/include")
install(TARGETS raw ARCHIVE DESTINATION lib)
install(DIRECTORY "${RAW_SOURCE}/libraw" DESTINATION include FILES_MATCHING PATTERN "*.h")
CMAKE
emcmake cmake -S "$work/build/raw-project" -B "$work/build/raw" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release "-DCMAKE_CXX_FLAGS_RELEASE=$flags" \
    "-DCMAKE_INSTALL_PREFIX=$prefix" "-DRAW_SOURCE=$raw"
cmake --build "$work/build/raw" --parallel "$jobs"
cmake --install "$work/build/raw"
echo "WebAssembly includes: $prefix/include"
echo "Link in order: $prefix/lib/libraw.a $prefix/lib/libjpeg.a"
