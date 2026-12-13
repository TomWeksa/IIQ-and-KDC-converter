"""Check sequential writes and collision handling in a temporary Chromium context.

The native picker is replaced by a real directory handle in browser-private
storage. This exercises the filesystem API, not the OS permission dialogue.
"""
from pathlib import Path
import argparse
from playwright.sync_api import sync_playwright

DEFAULT = Path(__file__).resolve().parents[1] / 'build' / 'IIQ-and-KDC-converter.html'
SETUP = """
async () => {
  const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('Exports', {create:true});
  const existing = await folder.getFileHandle('First.jpg', {create:true});
  const writer = await existing.createWritable();
  await writer.write('keep');
  await writer.close();
  window.testFolder = folder;
  window.showDirectoryPicker = async options => {
    if (options.mode !== 'readwrite') throw Error('Expected write access');
    return folder;
  };
  // Pause the next decode until the first file is inspected.
  const original = convert;
  let calls = 0;
  convert = async (...args) => {
    if (++calls === 2) await new Promise(resolve => { window.continueBatch = resolve; });
    return original(...args);
  };
}
"""
INSPECT = """
async () => {
  const result = {};
  for await (const [name, entry] of testFolder) {
    const file = await entry.getFile();
    const prefix = new Uint8Array(await file.slice(0,2).arrayBuffer());
    result[name] = file.size === 4 ? await file.text() : (prefix[0]===255 && prefix[1]===216 && file.size>128);
  }
  return result;
}
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('kdc', type=Path)
    parser.add_argument('iiq', type=Path)
    parser.add_argument('--app', type=Path, default=DEFAULT)
    parser.add_argument('--executable')
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.executable)
        try:
            page = browser.new_page()
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)[:100]))
            page.on('download', lambda d: errors.append('Unexpected download'))
            # Playwright fulfils this secure origin locally. The origin-private
            # filesystem may be unavailable on file URLs. No server is used.
            page.route('**/*', lambda r: r.fulfill(path=str(args.app.resolve()), content_type='text/html')
                       if r.request.url == 'https://converter.test/' else r.abort())
            page.goto('https://converter.test/')
            page.evaluate(SETUP)
            page.set_input_files('#pick', [
                {'name': name, 'mimeType': 'application/octet-stream', 'buffer': sample.read_bytes()}
                for name, sample in [('First.KDC', args.kdc), ('Next.IIQ', args.iiq)]
            ])
            page.check('input[value="1"]')
            y = page.locator('#run').bounding_box()['y']
            page.click('#destBtn')
            page.wait_for_selector('#destName:visible')
            assert page.inner_text('#destName') == 'Exports'
            page.click('#run')
            page.wait_for_selector('.ready + .active')
            first = {'First.jpg': 'keep', 'First (1).jpg': True}
            assert page.evaluate(INSPECT) == first
            assert page.inner_text('.ready .state') == 'Saved'
            assert page.is_disabled('#zipBtn')
            assert page.locator('#run').bounding_box()['y'] == y
            page.evaluate('continueBatch()')
            page.wait_for_selector('.ready + .ready', timeout=90000)
            assert page.evaluate(INSPECT) == {**first, 'Next.jpg': True}
            assert 'Saved 2 photos' in page.inner_text('#notice')
            page.click('#destBtn')  # Re-selecting the same directory preserves state.
            page.wait_for_selector('#settings:enabled')
            assert page.locator('.ready').count() == 2
            page.click('#zipBtn')
            assert page.is_hidden('#destName')
            assert page.locator('.pending').count() == 2
            # A denied write pauses the queue without marking any files as saved.
            page.evaluate('''() => {
                window.showDirectoryPicker = async () => ({
                    name:'Unavailable',
                    async getFileHandle(){ throw new DOMException('Access denied','NotAllowedError') }
                });
            }''')
            page.click('#destBtn')
            page.check('input[value="3"]')
            page.click('#run')
            page.wait_for_selector('#notice.warn')
            assert 'Saving paused' in page.inner_text('#notice')
            assert page.locator('.pending').count() == 2
            assert page.is_enabled('#zipBtn')
            assert not errors, errors
            print('Folder mode passed. First photo saved before second decode. Existing file preserved.')
        finally:
            browser.close()


if __name__ == '__main__':
    main()
