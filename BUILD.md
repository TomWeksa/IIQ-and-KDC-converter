# Building the offline converter

> **Start with the source ZIP.** Download [the converter](./IIQ-and-KDC-converter.html?raw=true), open it locally and select **About & licences** followed by **Download source ZIP**. Extract it first. The instructions below use the folder layout in that archive. This repository lists the files together at the top level.

The supplied HTML is ready to run. These steps are for developers rebuilding the WebAssembly module. The included project contains every source used for the decoder, interface and fonts. No photographs or user settings are included.

## Requirements

A development computer with Emscripten 3.1.74 on PATH, CMake, Ninja, Bash, tar and Python 3. The build has been exercised on Linux. Use a clean directory and activate the SDK as described in the [Emscripten installation guide](https://emscripten.org/docs/getting_started/downloads.html).

Run the following from the extracted folder containing `build.sh` and `pack.py`.

```sh
bash build.sh
```

The result is `build/IIQ-and-KDC-converter.html`. The script compiles the two static libraries in `webnative/`, links the converter, then assembles one local HTML file with the engine, worker, fonts, notices and a download of the corresponding source. The optional `JOBS` environment variable controls parallel build jobs. To rebuild only the page after front-end edits, run `python3 pack.py` after the first full build.

To relink with different library versions, build compatible static libraries for Emscripten, retaining JPEG decoding, lossless 16-bit JPEG encoding and exceptions. Set `WEB_LIBS` to an absolute directory containing `include/`, `lib/libraw.a` and `lib/libjpeg.a`, then run `bash build.sh`. Update the bundled sources and notices to match. To rebuild after editing the extracted library sources, use `bash webnative/build.sh third_party` before running the top-level build.

## Native components

- [LibRaw 0.22.3](https://www.libraw.org/download) under its LGPL 2.1 option. Source SHA-256 `789f3c33466210a1a0907f747a97c715d21bbf4af712f257fcbbd90111b227e4`.
- [libjpeg-turbo 3.2.1](https://github.com/libjpeg-turbo/libjpeg-turbo/releases/tag/3.2.1) with its IJG and BSD notices. Source SHA-256 `c27ad72a68da151177929aa969ae773a2da5ac2af9ce946079314fdac8cece7f`. This software is based in part on the work of the Independent JPEG Group.
- Emscripten builds a single-threaded module with WebAssembly SIMD. The browser transfers one source buffer into a local worker, which uses an in-memory filesystem. Each worker exits after that photo. No HTTP fetch or local web server is required.

## DC120 DNG layout

Version 1.3 uses the [Adobe DNG specification](https://helpx.adobe.com/content/dam/help/en/camera-raw/digital-negative/jcr_content/root/content/flex/items/position/position-par/download_section_733958301/download-1/DNG_Spec_1_7_1_0.pdf) conventions for reduced-quality previews, compression and colour (pages 13, 21–22 and 54–55). The first image directory references one 1280 × 960 baseline JPEG strip, with NewSubfileType 1, YCbCr 4:4:4 and sRGB. The RAW SubIFD holds the 848 × 976 CFA mosaic in losslessly compressed tiles. The writer commits those tiles and RAW metadata before demosaicing. It develops the preview from the 832 × 960 default crop and applies the 80/52 horizontal scale once. It never enlarges the camera thumbnail.

The unchanged Phase One DNG and standalone JPEG writers retain their version 1.2 software tags for byte-for-byte compatibility. The DC120 DNG writer uses version 1.3.

## Verification of the conversion engine

In the original engine checks the local page processed a nested folder containing both DC120 variants and a Phase One IIQ. Chromium, Firefox and WebKit on Linux were tested with network access blocked. The tests included individual downloads, a multi-image ZIP, duplicate names, mismatched filename case, skipping non-RAW files, missing or invalid input and stopping an import. WebKit testing does not certify all versions of Safari. The native folder picker depends on browser permissions.

The test set used [raw.pixls.us](https://raw.pixls.us/) examples for DC120 (561, 608), IQ140 (2023), IQ150 (4435), P30 (1291) and P65+ (2767). Some archived Phase One files use a .TIF extension and were staged as .IIQ. They are not redistributed. Browser DNGs and the native writer were checked separately from Lightroom. To verify lossless storage on a development machine, compile `tests/compare.cpp` and `native/dng.cpp` with a native C++17 compiler against the same LibRaw and libjpeg-turbo versions. Run in an empty test folder with representative raw paths as arguments. It writes each DNG, opens it in a fresh decoder and compares the entire stored mosaic with the calibrated sensor values. This checks the raw plane, not the final colour rendering in a specific editor.

Useful references include [browser folder selection](https://developer.mozilla.org/en-US/docs/Web/API/HTMLInputElement/webkitdirectory), [directory handles](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker) and [Emscripten filesystem](https://emscripten.org/docs/api_reference/Filesystem-API.html).

## Browser regression tests

Install Python 3, Playwright, Pillow, NumPy and rawpy on the development computer to run the tests. The offline converter includes its own codecs. Run them from the source directory after building. Supply two different DC120 files and one IIQ. Use a small IIQ for the folder test because the browser automation layer buffers the file.

```sh
python3 -m pip install playwright pillow numpy rawpy
python3 -m playwright install chromium firefox webkit
python3 tests/offline.py first.KDC second.KDC back.IIQ --browser chromium
python3 tests/offline.py first.KDC second.KDC back.IIQ --browser firefox
python3 tests/offline.py first.KDC second.KDC back.IIQ --browser webkit
python3 tests/folder.py first.KDC back.IIQ
python3 tests/sources.py first.KDC second.KDC back.IIQ
```

The offline test opens a local HTML file, blocks HTTP requests and checks multi-file and single-file downloads, duplicate names, failed inputs and embedded source. It also opens the first directory in Pillow, reads the 1280 × 960 JPEG and compares every decoded RAW sample to the input using rawpy. The folder test substitutes a browser-private directory handle for the native picker. It pauses the second decode and checks that the first file was written and an existing photo remained untouched. To verify system integration manually, choose a new folder in Chrome or Edge, approve writing and watch the folder during a batch. Cancel the picker once to check that the previous destination stays selected.

The Chromium source test simulates the Windows platform hint, opens the in-page drop area and drops a real folder with nested images using the browser debugging protocol. It verifies that only the optional Browse action launches a native system chooser, intercepts that action, and exercises read-only scanning with a disk-backed handle. This does not test the Windows shell itself. Also check a local copy on Windows 11 with Chrome. Confirm that Add folder opens the drop area without invoking a system dialog and that a folder dragged from File Explorer yields the expected count. Source access uses [showDirectoryPicker](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker) and [drag handles](https://developer.mozilla.org/en-US/docs/Web/API/DataTransferItem/getAsFileSystemHandle) where available.
