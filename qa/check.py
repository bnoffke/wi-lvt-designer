"""Headless smoke and performance check of the page.

    npm run dev    # http://127.0.0.1:5174/
    uv run python qa/check.py [--url URL] [--cold]

Defaults to the dev server with local web assets (scripts/dev-assets.py). A
persistent profile (qa/.profile) keeps the IndexedDB cache between runs; --cold
starts empty to measure a first visit. Screenshots and qa/out/perf.json land in
qa/out/.
"""

import argparse
import json
import shutil
import statistics
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "out"
PROFILE = ROOT / ".profile"
ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
BUDGETS = {"recolor_ms": 60, "recolor_idle_ms": 400, "page_painted_ms": 4000}

IDLE_JS = """(t) => new Promise((res) => {
    const m = window.__lvt.perf.map; const done = () => res(true);
    m.once('idle', done); m.triggerRepaint(); setTimeout(done, t);
})"""


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:5174/?manifest=/dev-assets/manifest.json")
    ap.add_argument("--cold", action="store_true")
    args = ap.parse_args()
    OUT.mkdir(exist_ok=True)
    if args.cold and PROFILE.exists():
        shutil.rmtree(PROFILE)
    report: dict = {"cold": args.cold, "failures": []}
    with sync_playwright() as pw:
        ctx = pw.chromium.launch_persistent_context(
            str(PROFILE), headless=True, args=ARGS, viewport={"width": 1360, "height": 900}, device_scale_factor=1
        )
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        page.on("console", lambda m: m.type in ("error", "warning") and print(f"  [console.{m.type}] {m.text[:300]}"))
        page.on("pageerror", lambda e: print(f"  [pageerror] {e}"))
        page.goto(args.url)
        page.wait_for_function("window.__lvt && Number.isFinite(window.__lvt.perf.mapReadyMs)", timeout=120_000)
        marks = page.evaluate("""() => Object.fromEntries(performance.getEntriesByType('mark').map(m => [m.name, Math.round(m.startTime)]))""")
        presets = page.evaluate("() => performance.getEntriesByName('presets')[0]?.duration")
        report["marks"] = marks
        report["presets_ms"] = round(presets or 0, 1)
        report["map_ready_ms"] = round(page.evaluate("window.__lvt.perf.mapReadyMs"))
        print("marks", marks, "presets", report["presets_ms"], "map ready", report["map_ready_ms"])
        page.screenshot(path=str(OUT / "desktop-full.png"), full_page=True)

        # Zoom into parcels, then step through the years.
        page.locator(".map-card").scroll_into_view_if_needed()
        page.evaluate("() => window.__lvt.perf.map.jumpTo({center: [-89.392, 43.072], zoom: 15})")
        page.evaluate(IDLE_JS, 20000)
        page.locator(".map-card").screenshot(path=str(OUT / "map-parcels.png"))
        rec, idle = [], []
        h = page.evaluate("window.__lvt.ctx.S.h")
        for y in range(1, h + 1):
            page.evaluate("(y) => window.__lvt.ctx.setYear(y)", y)
            page.wait_for_function("(n) => window.__lvt.perf.recolors >= n", arg=y + 1, timeout=10000)
            t0 = time.time()
            page.wait_for_function("() => Number.isFinite(window.__lvt.perf.recolorIdleMs)", timeout=20000)
            page.evaluate(IDLE_JS, 20000)
            rec.append(page.evaluate("window.__lvt.perf.recolorMs"))
            idle.append(page.evaluate("window.__lvt.perf.recolorIdleMs"))
            page.evaluate("() => { window.__lvt.perf.recolorIdleMs = NaN }")
            _ = t0
        report["recolor_ms"] = round(statistics.median(rec), 1)
        report["recolor_idle_ms"] = round(statistics.median(idle), 1)
        print(f"recolor median {report['recolor_ms']} ms, to idle {report['recolor_idle_ms']} ms over {len(rec)} years")
        page.locator(".map-card").screenshot(path=str(OUT / "map-land-only.png"))

        # Drag a path dot for a second and count long tasks.
        page.evaluate("""() => { window.__long = []; new PerformanceObserver(l => window.__long.push(...l.getEntries().map(e => e.duration))).observe({type: 'longtask', buffered: false}); }""")
        page.evaluate("() => window.__lvt.ctx.setYear(4)")
        page.locator("#matrix").scroll_into_view_if_needed()
        dot = page.locator('#matrix [data-year="4"]').bounding_box()
        before = page.evaluate("window.__lvt.perf.recolors")
        x, y0 = dot["x"] + dot["width"] / 2, dot["y"] + dot["height"] / 2
        page.mouse.move(x, y0)
        page.mouse.down()
        t0 = time.time()
        for k in range(40):
            page.mouse.move(x + k * 4, y0 - k * 2)
        during = page.evaluate("window.__lvt.perf.recolors") - before
        page.mouse.up()
        drag_s = time.time() - t0
        page.wait_for_function("(n) => window.__lvt.perf.recolors > n", arg=before + during, timeout=10000)
        page.wait_for_timeout(400)
        long = page.evaluate("window.__long")
        report["drag"] = {"moves": 40, "seconds": round(drag_s, 2), "recolors_during": during, "recolors_after": page.evaluate("window.__lvt.perf.recolors") - before - during,
                          "longtasks": len(long), "longest_ms": round(max(long, default=0))}
        print("drag", report["drag"])

        # $ toggle, search and the selected property.
        page.click('#unit button[data-unit="usd"]')
        page.locator("#search input").fill("2 E Main")
        page.wait_for_selector("#search-results li[role=option]", timeout=30000)
        page.keyboard.press("Enter")
        page.wait_for_selector("#picked:not([hidden])", timeout=10000)
        page.evaluate(IDLE_JS, 20000)
        page.locator(".map-card").screenshot(path=str(OUT / "map-usd-picked.png"))
        report["picked"] = page.locator("#picked .head").inner_text()
        print("picked", report["picked"])

        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(800)
        page.screenshot(path=str(OUT / "mobile-full.png"), full_page=True)
        ctx.close()

    painted = report["marks"].get("page:painted", 1e9) - report["marks"].get("app:start", 0)
    for k, v in (("recolor_ms", report["recolor_ms"]), ("recolor_idle_ms", report["recolor_idle_ms"]), ("page_painted_ms", painted)):
        if v > BUDGETS[k]:
            report["failures"].append(f"{k} = {v} (budget {BUDGETS[k]})")
    (OUT / "perf.json").write_text(json.dumps(report, indent=1))
    print("failures:", report["failures"] or "none")


if __name__ == "__main__":
    main()
