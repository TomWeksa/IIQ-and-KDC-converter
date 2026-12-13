# IIQ and KDC converter · Desktop 1.3

An offline browser tool for Phase One IIQ and Kodak DC120 KDC files.

## Start

1. Save the single HTML file or extract the optional ZIP, then open **IIQ-and-KDC-converter.html** in a current desktop browser. Use **Open with** if the file opens in a text editor. Open a local copy instead of a GitHub or chat preview.
2. Drop a folder from File Explorer or Finder onto the window. You can also use **Choose files** or **Add folder**. Folder selection includes subfolders. A card reader must be visible to your operating system.
3. Select the output format. Under **Save to**, choose **ZIP archive** or **Choose folder**. For folder mode, use the native file browser to select a destination separate from the originals and allow writing. **Change folder** lets you pick another location. Cancelling the picker keeps the previous destination.
4. Click **Convert files** or **Copy**. Keep the card connected until saving finishes.

### Importing on Windows

**Add folder** first opens a drop area inside the converter. Press **Win + E**, find the **DCIM** folder on the card and drag its folder icon into the box. You can also drag a folder straight into the main window. This avoids the system dialog, which can cause some browsers to close before a folder appears. If your system dialog works normally, use **Browse folders…** for a read-only source picker. The output picker has separate write permissions.

The converter checks file names before opening raw files in supported browsers. **Cancel scan** leaves your previous selection intact. The list shows up to 60 photos per page to limit preview memory. **Convert files** processes the entire queue across all pages. Selecting the same source folder twice skips matching files.

### ZIP archive

One ZIP downloads automatically after the last conversion. It holds all successful outputs, even for a single photo. If the browser blocks the download, click **Download ZIP**. Individual arrows let you save separate photos. The ZIP groups files without recompressing them, so it can be almost as large as the sum of its contents. Smaller batches help when memory is limited.

### Choose folder

The converter finishes writing each file before starting the next conversion. No final download is needed. Try a current desktop Chrome or Edge for this mode. If folder writing is unavailable, the button is disabled and ZIP mode remains available. Some browsers or managed computers block writing to specific locations. Try a new folder in Pictures.

The app flattens subfolders in both modes. When a name is already taken it adds a number, such as `Frame (1).jpg`. If you stop a batch, previously saved photos stay on disk. Resume to finish any remaining files. Check the status beside each photo for errors. Changing the output settings starts a new export.

No server, internet access, login, plug-in, Termux or separate codec installation is required. You can move the HTML file to a USB stick or another computer. All processing happens locally. If you select a synced folder, your own sync software may upload what you save.

## Formats

| Output | Use |
| --- | --- |
| Raw DNG | Losslessly stores the calibrated raw mosaic decoded by LibRaw. Use for editing in compatible raw software. |
| JPEG | Full rendered size, 8-bit sRGB, quality 100 and 4:4:4 colour. JPEG is still lossy. It can be larger than the camera file. |
| 16-bit TIFF | Uncompressed rendered sRGB with 16 bits per channel. Can exceed 300 MB per frame. |
| Original | Copies the unchanged IIQ or KDC file. |

The converter accepts both uncompressed and JPEG-compressed DC120 KDCs. JPEG and TIFF use automatic white balance for these files. The DC120 uses non-square sensor pixels. Its DNG retains the 848 × 976 mosaic and describes a 1280 × 960 display crop. JPEG and TIFF show the full aspect-corrected 1301 × 976 image.

### Kodak DNG previews in version 1.3

Select **Raw DNG** for either DC120 KDC variant. Each DNG contains two images. A 1280 × 960 JPEG preview opens in viewers that read the first image, and the original 848 × 976 sensor samples remain available for RAW editing. The preview uses automatic white balance and JPEG quality 95 with 4:4:4 colour. It is separate from the quality 100 JPEG export. The preview adds a little processing time and disk space, about 0.6 MB per photo in two test files.

The file list still shows the camera’s small thumbnail. RAW editors may render colours or framing differently from the embedded JPEG. For an older DNG, convert the source KDC again to create a new copy with the larger preview. The app accepts IIQ and KDC inputs only. Existing files stay untouched.

## Practical limits

- Use a current 64-bit browser with WebAssembly SIMD, web workers and local file access enabled. Use ZIP archive if the folder picker is unavailable or blocked.
- Conversion runs one frame at a time. Individual raw inputs for conversion are limited to 512 MB. Very large digital backs and high-resolution TIFFs can exceed browser memory. For a large card, use a direct destination or smaller batches.
- Unsaved ZIP results live only in this tab. Save them before changing settings, removing the files or closing the tab. There is no permanent import history. Repeating a batch can create more copies.
- Supported filenames end in .iiq or .kdc, in any letter case. It does not scan raw files named .tif. Other Kodak models and unusual Phase One formats may not decode. Embedded thumbnails may be absent or differ from the final rendering.
- Keep the originals and test a representative frame in your editor. DNG does not embed the original camera file. Metadata, camera calibration and colour interpretation can vary across converters, including the Android app. Exposure, date, lens and camera details can be retained in exported photos.

The About & licences panel includes a downloadable copy of the source. This software is based in part on the work of the Independent JPEG Group. Independent project with no affiliation to Phase One, Kodak or Adobe.

See [BUILD.md](./BUILD.md) for developer instructions, tests and source credits.
