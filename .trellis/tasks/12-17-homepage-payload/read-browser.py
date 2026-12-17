"""Read anonymous homepage timings from two local Next production servers.

Usage: python3 read-browser.py http://127.0.0.1:3101 http://127.0.0.1:3102
Requires Playwright for Python and its Chromium; optionally set CHROMIUM_PATH.
"""
import json
import os
import statistics
import sys
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


def measure(browser, origin, width, height, throttle=True):
    context = browser.new_context(
        viewport={"width": width, "height": height},
        is_mobile=width == 390,
        has_touch=width == 390,
        device_scale_factor=2 if width == 390 else 1,
        locale="zh-CN",
        timezone_id="Asia/Shanghai",
    )
    try:
        page = context.new_page()
        page.add_init_script("""window.lastLCP = null;
          new PerformanceObserver(entries => {
            window.lastLCP = entries.getEntries().at(-1)?.startTime;
          }).observe({type: 'largest-contentful-paint', buffered: true});
        """)
        if throttle:
            session = context.new_cdp_session(page)
            session.send("Network.enable")
            session.send("Network.emulateNetworkConditions", {
                "offline": False, "latency": 40, "downloadThroughput": 5_000_000,
                "uploadThroughput": 2_000_000, "connectionType": "wifi",
            })
        requests, errors = [], []
        page.on("request", lambda r: requests.append(1) if r.url.startswith("http") else None)
        page.on("response", lambda r: errors.append(r.status) if r.status >= 400 else None)
        page.on("pageerror", lambda e: errors.append("pageerror"))
        response = page.goto(origin, wait_until="load", timeout=60_000)
        page.wait_for_timeout(1400)
        stats = page.evaluate("""() => {
          const n = performance.getEntriesByType("navigation")[0];
          const files = performance.getEntriesByType("resource").filter(x => x.name.startsWith("http"));
          return {
            headersMs: Math.round(n.responseStart), htmlMs: Math.round(n.responseEnd),
            fcpMs: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime || 0),
            lcpMs: Math.round(window.lastLCP || 0),
            bytes: files.reduce((acc, e) => acc + e.transferSize, n.transferSize),
            cards: document.querySelectorAll("[data-gallery-card]").length
          };
        }""")
        if not response.ok or errors or not stats["fcpMs"] or not stats["lcpMs"] or not stats["cards"]:
            raise SystemExit(f"Invalid measurement: {response.status}, {stats}, errors={errors}")
        return {**stats, "requests": len(requests)}
    finally:
        context.close()


if __name__ == "__main__":
    origins = sys.argv[1:]
    if len(origins) != 2:
        raise SystemExit(__doc__)
    for origin in origins:
        url = urlsplit(origin)
        if (url.scheme != "http" or url.hostname != "127.0.0.1" or url.username is not None
                or not url.port or url.path not in ("", "/") or url.query or url.fragment):
            raise SystemExit("Use only two IP loopback origins with explicit port numbers.")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path=os.getenv("CHROMIUM_PATH"), headless=True,
            args=["--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"],
        )
        for viewport in [(390, 844), (1440, 900)]:
            runs = [[], []]
            for origin in origins:
                measure(browser, origin, *viewport, throttle=False)
            for i in range(3):
                for j in ((0, 1) if i % 2 == 0 else (1, 0)):
                    runs[j].append(measure(browser, origins[j], *viewport))
            for label, samples in zip(["before", "after"], runs):
                stats = {k: statistics.median(x[k] for x in samples) for k in samples[0]}
                print(json.dumps({"version": label, "width": viewport[0], **stats}))
        browser.close()
