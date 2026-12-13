# IIQ and KDC converter

> **Looking for the tool? [Download the single HTML file here](./IIQ-and-KDC-converter.html?raw=true).**
>
> Right-click the link and choose **Save link as…**. Keep the **.html** extension, then double-click the saved file to open the converter. That one file is all you need. It works offline.
>
> If you see code, open the [file page](./IIQ-and-KDC-converter.html) and click **Download raw file**, or [download the ZIP](./IIQ-and-KDC-converter.zip?raw=true) and extract it.

<img align="right" width="155" alt="" src="./card.svg">

Convert Phase One **IIQ** and Kodak DC120 **KDC** photos on your computer. Your photos stay local. No installation, account, browser extensions or server required.

**Desktop v1.3** &nbsp; · &nbsp; [User guide](./README%20%282%29.md) &nbsp; · &nbsp; [Build from source](./BUILD.md)

**New in 1.3** · Kodak DC120 DNGs now include a **1280 × 960 JPEG preview** in place of the 80 × 60 thumbnail. Both KDC variants keep every decoded RAW sample. Phase One conversion is unchanged.

## Convert your first photos

1. Open the saved **IIQ-and-KDC-converter.html** in a current 64-bit desktop browser.
2. Drag the card’s **DCIM** folder from File Explorer or Finder into the page. Subfolders are included. You can also select individual photos with **Choose files**.
3. Select a format and destination, then click **Convert files**. Leave the card connected until saving finishes.

**Using Chrome on Windows?** Click **Add folder**, press **Win + E** and drag a folder into the box. This skips the system folder dialog. **Browse folders…** opens it if you prefer. Selecting the card’s photo folder can work when the browser restricts access to the whole drive.

## Where do the photos go?

| Save to | What happens |
| --- | --- |
| **ZIP archive** | The browser downloads one ZIP at the end, even for a single photo. If the download is blocked, click **Download ZIP**. |
| **Choose folder** | Select a writable folder in the system file browser. The converter saves each image as it finishes. This is the better choice for a full card or large TIFFs. |

Both modes put all outputs in one place. Two files named `Frame.IIQ` in different folders become `Frame.dng` and `Frame (1).dng`. The converter leaves your camera files alone.

Use a current desktop Chrome or Edge for direct folder saving. If your browser lacks [folder write access](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker), choose ZIP. The app runs locally on Windows, macOS or Linux with a compatible browser. Your own cloud sync settings still apply.

## Choose a format

| Format | When to use it |
| --- | --- |
| **Raw DNG** | For RAW editing. Stores the calibrated sensor mosaic with lossless compression. |
| **JPEG** | For sharing. Full rendered size, quality 100, 4:4:4 colour, sRGB. JPEG compression is lossy. |
| **16-bit TIFF** | For a rendered image with 16 bits per channel. Allow plenty of disk space. |
| **Original** | For copying IIQ or KDC files unchanged. |

Keep your originals and try one photo in your editor first. Both uncompressed and JPEG-compressed DC120 KDC files are supported. Other Kodak models may use a different format.

## Project files

For a buildable copy, open the converter and select **About & licences → Download source ZIP**. The archive includes the interface, native converter, codec sources, build scripts and tests in their original folders. [SHA-256 checksums](./SHA256SUMS.txt) are provided for the HTML and ZIP downloads.

Independent project with no affiliation to Phase One, Kodak or Adobe. This software is based in part on the work of the Independent JPEG Group. See the [notices and licences](./NOTICES.txt).
