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
# A five-phase path, so there is something to step through and drag.
SAMPLE = "#lens=typ&pts=20000.60000_40000.90000_60000.80000_80000.40000_100000.0&ph=0"
BUDGETS = {"recolor_ms": 60, "recolor_idle_ms": 400, "page_painted_ms": 4000}

IDLE_JS = """(t) => new Promise((res) => {
    const m = window.__lvt.perf.map; const done = () => res(true);
    m.once('idle', done); m.triggerRepaint(); setTimeout(done, t);
})"""

# What is wrong after a jump, or ''. The end of the page can stop a section short of the top.
JUMP_JS = """(k) => {
    const b = document.querySelectorAll('#toc button')[k], h = document.getElementById(b.dataset.to), y = h.getBoundingClientRect().top;
    const end = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
    const stuck = [...document.querySelectorAll('#toc, .controls')].filter(e => getComputedStyle(e).position === 'sticky' && e.offsetWidth > 300);
    const low = Math.max(0, ...stuck.map(e => e.getBoundingClientRect()).filter(r => r.top < 80).map(r => r.bottom));
    if (!b.hasAttribute('aria-current')) return 'not marked';
    if (y < low - 1) return `heading at ${Math.round(y)}, under the bar ending at ${Math.round(low)}`;
    if (!end && y > low + 60) return `heading at ${Math.round(y)}, far below ${Math.round(low)}`;
    return '';
}"""


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:5174/?manifest=/dev-assets/manifest.json" + SAMPLE)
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
        # Drawing errors are bugs in the page; a failed download can be the network.
        page.on("pageerror", lambda e: report["failures"].append(f"page error: {str(e)[:200]}"))
        page.on("console", lambda m: m.type == "error" and "attribute" in m.text and report["failures"].append(m.text[:200]))
        page.goto(args.url)
        page.wait_for_function("window.__lvt && Number.isFinite(window.__lvt.perf.mapReadyMs)", timeout=120_000)
        marks = page.evaluate("""() => Object.fromEntries(performance.getEntriesByType('mark').map(m => [m.name, Math.round(m.startTime)]))""")
        report["marks"] = marks
        report["map_ready_ms"] = round(page.evaluate("window.__lvt.perf.mapReadyMs"))
        print("marks", marks, "map ready", report["map_ready_ms"])
        page.screenshot(path=str(OUT / "desktop-full.png"), full_page=True)

        # Zoom into parcels, then step through the phases.
        page.locator(".map-card").scroll_into_view_if_needed()
        page.evaluate("() => window.__lvt.perf.map.jumpTo({center: [-89.392, 43.072], zoom: 15})")
        page.evaluate(IDLE_JS, 20000)
        page.locator(".map-card").screenshot(path=str(OUT / "map-parcels.png"))
        rec, idle = [], []
        h = page.evaluate("window.__lvt.ctx.S.path.length - 1")
        for y in range(1, h + 1):
            page.evaluate("(y) => window.__lvt.ctx.setPhase(y)", y)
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
        print(f"recolor median {report['recolor_ms']} ms, to idle {report['recolor_idle_ms']} ms over {len(rec)} phases")
        page.locator(".map-card").screenshot(path=str(OUT / "map-land-only.png"))

        # Drag a phase dot for a second and count long tasks.
        page.evaluate("""() => { window.__long = []; new PerformanceObserver(l => window.__long.push(...l.getEntries().map(e => e.duration))).observe({type: 'longtask', buffered: false}); }""")
        page.evaluate("() => window.__lvt.ctx.setPhase(2)")
        page.locator('#matrix [data-phase="2"]').scroll_into_view_if_needed()
        dot = page.locator('#matrix [data-phase="2"]').bounding_box()
        before = page.evaluate("window.__lvt.perf.recolors")
        x, y0 = dot["x"] + dot["width"] / 2, dot["y"] + dot["height"] / 2
        page.mouse.move(x, y0)
        page.mouse.down()
        t0 = time.time()
        for k in range(40):
            page.mouse.move(x + k * 2, y0 - k * 2)
        during = page.evaluate("window.__lvt.perf.recolors") - before
        page.mouse.up()
        drag_s = time.time() - t0
        page.wait_for_function("(n) => window.__lvt.perf.recolors > n", arg=before + during, timeout=10000)
        page.wait_for_timeout(400)
        long = page.evaluate("window.__long")
        report["drag"] = {"moves": 40, "seconds": round(drag_s, 2), "recolors_during": during, "recolors_after": page.evaluate("window.__lvt.perf.recolors") - before - during,
                          "longtasks": len(long), "longest_ms": round(max(long, default=0))}
        print("drag", report["drag"])

        # Double-click the grid to add a phase.
        n0 = page.evaluate("window.__lvt.ctx.S.path.length")
        grid = page.locator("#matrix .grid-hit").bounding_box()
        page.mouse.dblclick(grid["x"] + grid["width"] * 0.3, grid["y"] + grid["height"] * 0.3)
        report["dblclick_added"] = page.evaluate("window.__lvt.ctx.S.path.length") - n0
        if report["dblclick_added"] != 1:
            report["failures"].append("double-click did not add a phase")
        print("double-click added", report["dblclick_added"], "phase")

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

        # Every overlay, then the renters and homeowners controls.
        for o in page.evaluate("[...document.querySelectorAll('#overlay button')].map(b => b.dataset.o ?? b.dataset.overlay)"):
            page.locator(f'#overlay button[data-o="{o}"], #overlay button[data-overlay="{o}"]').click()
            page.evaluate(IDLE_JS, 20000)
            if page.evaluate("window.__lvt.ctx.S.overlay") != o:
                report["failures"].append(f"overlay {o} did not switch")
        if page.evaluate("!!window.__lvt.ctx.tenure"):
            hood = "document.querySelectorAll('#tenure-hood svg path').length"
            page.wait_for_function(hood, timeout=20000)
            for sel in ("#t-measure", "#t-type"):
                for v in page.evaluate("(s) => [...document.querySelector(s).options].map(o => o.value)", sel):
                    page.select_option(sel, v)
                    if not page.evaluate(hood):
                        report["failures"].append(f"no area bars for {sel} = {v}")
            page.select_option("#t-type", "")
            page.click('#t-geo button[data-g="tracts"]')
            page.wait_for_function(hood, timeout=20000)
            if page.evaluate("!!window.__lvt.ctx.medians") and not page.locator("#tenure-people svg path").count():
                report["failures"].append("no householder bars")
            page.locator("#tenure").screenshot(path=str(OUT / "tenure.png"))
        else:
            print("no tenure columns in this data; section not checked")

        # Jump links: each lands its section below the sticky bars, stays marked and keeps the plan's URL.
        def jumps(label):
            page.evaluate("scrollTo(0, 0)")
            for k in range(page.locator("#toc button").count()):
                b = page.locator("#toc button").nth(k)
                if not b.is_visible():
                    continue
                url, name = page.url, b.inner_text()
                b.click()
                page.wait_for_timeout(200)
                bad = page.evaluate(JUMP_JS, k)
                if bad or page.url != url:
                    report["failures"].append(f"{label} jump to {name}: {bad or 'URL changed'}")

        page.emulate_media(reduced_motion="reduce")
        jumps("desktop")
        page.set_viewport_size({"width": 900, "height": 1000})
        page.wait_for_timeout(500)
        jumps("tablet")
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(800)
        jumps("phone")
        page.evaluate("scrollTo(0, 0)")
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
