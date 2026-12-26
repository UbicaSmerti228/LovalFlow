"""Measure a real CHiAKi render using a local bank and Playwright Chromium."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import statistics
import threading

from playwright.sync_api import sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def end_headers(self):
        if self.server.turbo:
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        super().end_headers()


INIT = """async () => {
    const {defaults} = await import('./score.mjs');
    const worker = new Worker('worker.mjs', {type: 'module'});
    window.step = (pitch, gain) => new Promise((resolve, reject) => {
        const start = performance.now();
        const timer = setTimeout(() => reject(Error('render timeout')), 300000);
        worker.onerror = e => reject(Error(e.message));
        worker.onmessage = ({data: m}) => {
            if (m.error) return reject(Error(m.error));
            if (!m.audio) return;
            clearTimeout(timer);
            let peak = 0;
            for (const v of m.audio) peak = Math.max(peak, Math.abs(v));
            resolve({pitch, gain, ms: performance.now() - start, samples: m.audio.length,
                     peak, threads: m.metrics.threads, runs: m.metrics.modelRuns});
        };
        worker.postMessage({id: 1, bankFile: document.querySelector('#bankFile').files[0],
            mobile: true, performanceMode: 'auto', params: {...defaults, steps: 6},
            notes: [{id: 'one', label: 'ма', phones: ['ru/m','ru/a'], midi: pitch, duration: .75,
                     start: 0, gain, lang: 'ru', stress: true, expression: {}}]});
    });
    return {isolated: crossOriginIsolated, memory: navigator.deviceMemory,
            cores: navigator.hardwareConcurrency};
}"""


def run(pw, folder, args):
    root = Path(folder).resolve()
    if not (root / "synth" / "worker.mjs").is_file():
        raise ValueError(f"{root} must be a VocaFlow dist directory")
    handler = partial(Handler, directory=str(root))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        server.turbo = args.turbo
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(executable_path=args.chromium, args=["--disable-gpu"])
        try:
            page = browser.new_page(viewport={"width": 390, "height": 844},
                                    is_mobile=True, has_touch=True)
            page.goto(f"http://127.0.0.1:{server.server_port}/synth/")
            page.set_input_files("#bankFile", args.bank)
            print(root, browser.version, page.evaluate(INIT), flush=True)
            times = []
            for midi, gain in [(64, 1), (64, 1), (64, .65), (65, 1), (66, 1), (67, 1), (67, .4)]:
                result = page.evaluate("([p,g]) => window.step(p,g)", [midi, gain])
                print(json.dumps(result), flush=True)
                if not result["peak"] or not result["samples"]:
                    raise ValueError("Empty or invalid PCM")
                times.append(result["ms"])
            print(f"Cold {times[0]:.1f} ms, pitch median {statistics.median(times[3:6]):.1f} ms")
        finally:
            browser.close()
            server.shutdown()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bank", type=Path, required=True, help="CHiAKi v1.8.3 ZIP")
    parser.add_argument("--chromium", help="Optional path to a Chromium executable")
    parser.add_argument("--turbo", action="store_true", help="Enable COOP/COEP for multithreaded WASM")
    parser.add_argument("folders", nargs="+", help="One or more dist directories")
    options = parser.parse_args()
    with sync_playwright() as playwright:
        for directory in options.folders:
            run(playwright, directory, options)
