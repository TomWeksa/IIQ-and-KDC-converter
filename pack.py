"""Package a local HTML app, the public download and a GitHub-ready tree."""
from base64 import b64encode
from hashlib import sha256
from html import escape
from pathlib import Path
import re
import zipfile


ROOT = Path(__file__).resolve().parent
BUILD = ROOT / 'build'
NAME = 'IIQ-and-KDC-converter'
FILES = (
    'README.md', 'BUILD.md', 'repository.md', 'build.sh', 'pack.py', 'webnative/build.sh',
    'app/card.svg', 'app/index.html', 'app/main.js', 'app/style.css',
    'app/thumbnail.js', 'app/worker.js', 'app/zip.js', 'app/source.js',
    'native/browser.cpp', 'native/dng.cpp',
    'tests/compare.cpp', 'tests/folder.py', 'tests/offline.py', 'tests/sources.py',
    'third_party/LibRaw-0.22.3.tar.gz', 'third_party/libjpeg-turbo-3.2.1.tar.gz',
    'fonts/DMSans_400Regular.ttf', 'fonts/DMSans_700Bold.ttf',
)
NOTICES = sorted('licences/' + p.name for p in (ROOT / 'licences').iterdir()
                 if p.is_file() and not p.name.startswith('.') and p.suffix in {'.txt', '.md', '.ijg'})


def read(name):
    return (ROOT / name).read_text(encoding='utf-8')


def encoded(name):
    return b64encode((ROOT / name).read_bytes()).decode('ascii')


def bundle(path, entries):
    """Use fixed times, ordering and permissions. Exclude the user's build tree."""
    with zipfile.ZipFile(path, 'w') as archive:
        for name, data in sorted(entries.items()):
            info = zipfile.ZipInfo(name, (2026, 12, 13, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (0o100755 if name.endswith('.sh') else 0o100644) << 16
            archive.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=7)


def render(source):
    replacements = {
        'source': encoded(source),
        'fontregular': encoded('fonts/DMSans_400Regular.ttf'),
        'fontbold': encoded('fonts/DMSans_700Bold.ttf'),
        'style': read('app/style.css'),
        'card': read('app/card.svg'),
        'wasm': encoded('build/engine.wasm'),
        'licenses': escape('\n\n'.join(Path(n).name + '\n\n' + read(n) for n in NOTICES)),
        'worker': read('build/engine.js') + '\n' + read('app/worker.js'),
        'js': '\n'.join(read('app/' + n + '.js') for n in ('thumbnail', 'zip', 'main', 'source')),
    }
    if '</script' in (replacements['worker'] + replacements['js']).lower():
        raise ValueError('Unexpected closing script tag')
    html = re.sub(r'@@([a-z]+)@@', lambda m: replacements[m[1]], read('app/index.html'))
    if '@@' in html:
        raise ValueError('Unfilled HTML template token')
    return html.encode('utf-8')


def main():
    BUILD.mkdir(exist_ok=True)
    files = {n: (ROOT / n).read_bytes() for n in (*FILES, *NOTICES)}
    src = BUILD / (NAME + '-source.zip')
    bundle(src, {NAME + '/' + n: data for n, data in files.items()})

    html = BUILD / (NAME + '.html')
    html.write_bytes(render(src))
    release = BUILD / (NAME + '.zip')
    bundle(release, {html.name: html.read_bytes()})
    checksum = ''.join(sha256(path.read_bytes()).hexdigest() + '  ' + path.name + '\n'
                       for path in (html, release))
    (BUILD / 'SHA256SUMS.txt').write_bytes(checksum.encode('ascii'))

    repo = {'source/' + n: data for n, data in files.items()}
    repo.update({'README.md': files['repository.md'], 'SHA256SUMS.txt': checksum.encode('ascii'),
                 html.name: html.read_bytes(), release.name: release.read_bytes()})
    # Preserve the directory already used by the public repository. Add the
    # landing page at the root so GitHub displays the single-file link there.
    repo = {NAME + '/' + n: data for n, data in repo.items()}
    front = read('repository.md').replace('](./', '](./' + NAME + '/')
    front = front.replace('src="./', 'src="./' + NAME + '/')
    repo['README.md'] = front.encode('utf-8')
    if len(repo) > 100 or max(map(len, repo.values())) >= 25 * 1024**2:
        raise ValueError('Repository exceeds the GitHub web uploader limits')
    upload = BUILD / (NAME + '-GitHub.zip')
    bundle(upload, repo)
    for path in (src, html, release, upload):
        print(path.name, path.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
