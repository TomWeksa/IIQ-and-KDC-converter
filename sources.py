"""Chromium regression checks using disk-backed drag-and-drop and read handles.

Pass two DC120 samples and an IIQ. The Windows branch is simulated to test
the UI logic. Native system dialog acceptance needs a separate manual check.
"""
import argparse
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright

from offline import batch, DEFAULT


def drag(page, cdp, folder, target):
    box = page.locator(target).bounding_box()
    data = dict(items=[], files=[str(folder)], dragOperationsMask=1)
    for event in ['dragEnter', 'dragOver', 'drop']:
        cdp.send('Input.dispatchDragEvent', dict(type=event, x=box['x'] + 24,
                                                y=box['y'] + 24, data=data))


def wait_for_count(page, count):
    page.wait_for_selector(f'#count:text-is("{count}")')
    page.wait_for_selector('#run:enabled')


def test_sources(browser, app, fixtures, root):
    card = root / 'CF card'
    dcim = card / 'DCIM'
    back = dcim / '100PHASE'
    back.mkdir(parents=True)
    for sample, dest in zip(fixtures, [dcim/'A.KDC', dcim/'B.kDc', back/'Back.IIQ']):
        shutil.copyfile(sample, dest)
    for i in range(165):
        (card / f'skip-{i}.txt').write_bytes(b'skip')
    (card/'._image.IIQ').write_bytes(b'sidecar')
    ctx = browser.new_context(offline=True)
    # Simulate only the Windows platform hint. No mock during folder drop.
    ctx.add_init_script("""Object.defineProperty(navigator,'userAgentData',
                             {value:{platform:'Windows'}});""")
    page = ctx.new_page()
    errors, dialogs = [], []
    page.on('pageerror', lambda e: errors.append(str(e)[:100]))
    page.on('request', lambda r: errors.append(r.url[:100]) if r.url.startswith('http') else None)
    page.goto(app.resolve().as_uri())
    cdp = ctx.new_cdp_session(page)
    cdp.send('Page.enable')
    cdp.send('Page.setInterceptFileChooserDialog', {'enabled': True})
    cdp.on('Page.fileChooserOpened', lambda event: dialogs.append(event))
    page.click('#addFolder')
    page.wait_for_selector('#folderDrop')
    assert not dialogs
    drag(page, cdp, card, '#folderDrop')
    wait_for_count(page, 3)
    assert 'Skipped 166' in page.inner_text('#notice')
    assert not dialogs and not page.is_visible('#modal')
    page.check('input[value="1"]')
    photos = batch(page, ['A.jpg', 'B.jpg', 'Back.jpg'])
    assert all(i.startswith(b'\xff\xd8') and i.endswith(b'\xff\xd9') for i in photos)
    # Only the explicit Browse button may launch a system picker. CDP
    # intercepts and cancels the request before the OS shows its window.
    page.click('#moreFolder')
    assert not dialogs
    page.click('#browseSource')
    page.wait_for_selector('#modal', state='hidden')
    page.wait_for_timeout(350)
    assert len(dialogs) == 1 and 'backendNodeId' not in dialogs[0], dialogs
    wait_for_count(page, 3)
    page.click('#clear')
    # Obtain an actual directory handle by dropping a folder, then simulate
    # choosing that handle at the system prompt. Also check duplicate detection.
    page.evaluate("""() => {
      window.addEventListener('drop', async e => {
        e.preventDefault(); e.stopImmediatePropagation();
        window.realSource = await e.dataTransfer.items[0].getAsFileSystemHandle();
        document.body.dataset.granted = 'yes';
      }, {capture:true,once:true});
    }""")
    drag(page, cdp, card, '#drop')
    page.wait_for_selector('body[data-granted=yes]')
    page.evaluate("""() => {
      window.calls = [];
      window.showDirectoryPicker=async options=>{
        calls.push(options); return window.realSource;
      };
    }""")
    for button in ['#addFolder', '#moreFolder']:
        page.click(button)
        page.click('#browseSource')
        wait_for_count(page, 3)
    page.wait_for_selector('#notice:text("Already listed 3 files")')
    assert page.evaluate('window.calls') == [
        dict(mode='read', id='iiq-kdc-source-v12', startIn='pictures')] * 2
    assert not errors, errors
    ctx.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('files', nargs=3, type=Path)
    parser.add_argument('--app', type=Path, default=DEFAULT)
    parser.add_argument('--executable')
    args = parser.parse_args()
    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.executable)
        try:
            test_sources(browser, args.app, args.files, Path(tmp))
            print('Source drop, Windows UI, read access, duplicate detection and ZIP passed')
        finally:
            browser.close()


if __name__ == '__main__':
    main()
