"""Smoke-test a local release. Pass one KDC, a second KDC and an IIQ as arguments."""
import argparse
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
import shutil

import numpy as np
import rawpy
from PIL import Image
from PIL.JpegImagePlugin import get_sampling
from playwright.sync_api import sync_playwright

NAME = 'IIQ-and-KDC-converter'
TITLE = 'IIQ and KDC converter'
DEFAULT = Path(__file__).resolve().parents[1] / 'build' / (NAME + '.html')


def get_download(page, button, expected):
    with page.expect_download(timeout=120000) as pending:
        page.locator(button).click()
    item = pending.value
    assert item.suggested_filename == expected, item.suggested_filename
    assert item.failure() is None
    return item.path()


def batch(page, expected):
    path = get_download(page, '#run', 'IIQ-and-KDC-photos.zip')
    with ZipFile(path) as archive:
        assert archive.testzip() is None
        assert sorted(archive.namelist()) == sorted(expected), archive.namelist()
        return [archive.read(n) for n in expected]


def check_dc120(source, dng):
    # A general TIFF reader should find a useful image in the first directory.
    # The raw editor must still find the original CFA data in the subdirectory.
    assert dng.startswith(b'II*\x00') and b'IIQ and KDC converter 1.3' in dng
    with Image.open(BytesIO(dng)) as preview:
        assert preview.size == (1280, 960)
        assert preview.tag_v2[254] == 1 and preview.tag_v2[259] == 7
        assert preview.tag_v2[262] == 6 and 330 in preview.tag_v2
        start, = preview.tag_v2[273]
        size, = preview.tag_v2[279]
        embedded = dng[start:start+size]
        assert embedded[:2] == b'\xff\xd8' and embedded[-2:] == b'\xff\xd9'
        preview.load()
    with Image.open(BytesIO(embedded)) as jpeg:
        assert jpeg.format == 'JPEG' and jpeg.size == (1280, 960)
        assert get_sampling(jpeg) == 0 and not jpeg.info.get('progressive')
        jpeg.load()
    with rawpy.imread(str(source)) as camera, rawpy.imread(BytesIO(dng)) as output:
        assert output.extract_thumb().format == rawpy.ThumbFormat.JPEG
        assert output.raw_image.shape == (976, 848)
        assert np.array_equal(output.raw_image, camera.raw_image)
        assert output.white_level == camera.white_level


def test_offline(page, app, samples):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)[:100]))
    page.route('http**', lambda route: (errors.append('Unexpected network request'), route.abort()))
    page.goto(app.as_uri())
    assert page.title() == TITLE and page.inner_text('h1') == TITLE
    assert page.get_attribute('#zipBtn', 'aria-pressed') == 'true'
    assert page.is_enabled('#destBtn') == page.evaluate("typeof showDirectoryPicker === 'function'")
    with TemporaryDirectory() as root:
        folder = Path(root) / 'DCIM'
        (folder / 'A').mkdir(parents=True)
        (folder / 'B').mkdir()
        for sample, rel in zip(samples, ['A/Frame.KDC', 'B/Frame.kdc', 'B/Back.IiQ']):
            shutil.copyfile(sample, folder / rel)
        (folder / 'skip.txt').write_text('Skip me')
        # Exercise the directory input used by Firefox and WebKit. On Chromium
        # the read-only picker and actual folder drops are tested in sources.py.
        if page.evaluate("typeof showDirectoryPicker === 'function'"):
            page.set_input_files('#folder', str(folder))
        else:
            with page.expect_file_chooser() as choice:
                page.click('#addFolder')
                if page.is_visible('#browseSource'):
                    page.click('#browseSource')
            choice.value.set_files(str(folder))
        page.wait_for_selector('#count:text-is("3")')
        assert 'Skipped 1' in page.inner_text('#notice')
        page.check('input[value="1"]')
        outputs = batch(page, ['Frame.jpg', 'Frame (1).jpg', 'Back.jpg'])
        assert all(b.startswith(b'\xff\xd8') and b.endswith(b'\xff\xd9') for b in outputs)
        assert all(b'IIQ and KDC converter 1.2' in b for b in outputs)
        assert outputs[0] != outputs[1]
        assert batch(page, ['Frame.jpg', 'Frame (1).jpg', 'Back.jpg']) == outputs
        page.check('input[value="0"]')
        first, second, back = batch(page, ['Frame.dng', 'Frame (1).dng', 'Back.dng'])
        check_dc120(samples[0], first)
        check_dc120(samples[1], second)
        assert b'IIQ and KDC converter 1.2' in back  # Unchanged IIQ writer.
        page.click('#clear')
        page.set_input_files('#pick', str(folder / 'A/Frame.KDC'))
        page.check('input[value="0"]')
        dng, = batch(page, ['Frame.dng'])
        assert dng == first
        page.check('input[value="2"]')
        tiff, = batch(page, ['Frame.tif'])
        assert tiff[:4] in (b'II*\x00', b'MM\x00*')
        page.check('input[value="3"]')
        original, = batch(page, ['Frame.KDC'])
        assert original == samples[0].read_bytes()
        page.click('#clear')
        (folder / 'bad.IIQ').write_bytes(b'broken')
        page.set_input_files('#pick', [str(folder / 'bad.IIQ'), str(folder / 'A/Frame.KDC')])
        page.check('input[value="1"]')
        good, = batch(page, ['Frame.jpg'])
        assert len(good) > 1000
        assert '1 file failed' in page.inner_text('#notice')
        page.click('#about')
        with ZipFile(get_download(page, '#sourceDownload', NAME + '-source.zip')) as src:
            assert src.testzip() is None
            assert NAME + '/app/main.js' in src.namelist()
    assert not errors, errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('files', nargs=3, type=Path)
    parser.add_argument('--app', type=Path, default=DEFAULT)
    parser.add_argument('--browser', default='chromium', choices=['chromium', 'firefox', 'webkit'])
    parser.add_argument('--executable')
    args = parser.parse_args()
    with sync_playwright() as driver:
        browser = getattr(driver, args.browser).launch(executable_path=args.executable)
        try:
            test_offline(browser.new_page(), args.app.resolve(), args.files)
            print(args.browser, browser.version, 'passed')
        finally:
            browser.close()


if __name__ == '__main__':
    main()
