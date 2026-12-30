#!/usr/bin/env python3
"""Headless, fully offline test of the World 3D page: console errors, every control, screenshots.

Setup:  pip install playwright pillow numpy && python -m playwright install chromium   (or CHROME=/path/to/chrome)
        npm install                       # the libraries the page loads from a CDN, and the test tools
        sh tools/fetch_vendor.sh          # puts them in vendor/ (CDN requests are answered from there)
        node tests/make_tiles.mjs         # synthetic vector tiles (OpenFreeMap requests are answered with them)
Run:    python3 tests/run.py [group ...]  # no argument: all of them, in the order of GROUPS
Screenshots land in tests/shots/ (git-ignored).
"""

import importlib
import os
import sys
import time
import traceback

from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import CHROME, check, results

GROUPS = 'map fresh theme location news snap speedo photo life drive follow flights mobile faults'.split()


def main(names):
    unknown = [n for n in names if n not in GROUPS]
    if unknown:
        sys.exit(f'No such group: {", ".join(unknown)}. There are: {" ".join(GROUPS)}')
    with sync_playwright() as p:
        for name in names or GROUPS:
            start = time.time()
            browser = p.chromium.launch(
                executable_path=CHROME,
                args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
            )
            try:  # a group that breaks off must not hide what the others find
                importlib.import_module(f'groups.{name}').run(browser)
            except Exception:
                check(f'{name}: ran to its end', False, traceback.format_exc()[-1500:])
            finally:
                browser.close()
            print(f'---- {name}: {time.time() - start:.0f} s', flush=True)
    failed = [r[0] for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed' + (f'; FAILED: {failed}' if failed else ''))
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
