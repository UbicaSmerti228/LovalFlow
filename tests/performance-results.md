# Performance measurements, VocaFlow 0.21
## Environment and test
Chromium cloud browser (8 logical CPUs, navigator.deviceMemory=8). One original, isolated test syllable "ма", E4, 0.75 s, CHiAKi v1.8.3, same six ONNX files, acoustic steps=6. Total elapsed time from worker request to PCM reception. Independent jobs within each series, same logical score, no pre-recorded sound. Model downloads/cache startup vary, so do not equate the first run with a fully cold cache or claim a universal first-render speedup. These are exploratory measurements, not a population/device benchmark.
 
| Scenario | 0.20 single thread (ms) | 0.21 auto single thread (ms) | 0.21 auto four threads (ms) | 0.21 fast four threads (ms) |
|---|---:|---:|---:|---:|
| Initial renderer start | 13552 | 12896 | 11242 | 12576 |
| Identical render (existing PCM cache) | 3 | 11 | 16 | 17 |
| Gain 0.6 | 10830 | 9 | 11 | 9 |
| Pitch +1 semitone | 11864 | 6111 | 3456 | 1529 |
| Pitch +2 semitones | 11165 | 5277 | 2564 | 1446 |
| Gain 0.8 | 11225 | 20 | 3 | 11 |

All outputs had 33587 samples, nonzero peak; the raw gain edit uses the *same* raw synthesized PCM as before the edit (test verified envelope output exactly); independent initial DiffSinger runs can vary because the model is stochastic. The benefit in gain-only edits (~500–1200× for typical measured samples) comes from not invoking ONNX at all, not speeding up the model by that factor. Fast-mode pitch edits were ~7.7× quicker in this test, after four ONNX sessions were retained. Mobile default uses a smaller memory budget and no retained heavy sessions unless explicitly selected.

## Pure CPU algorithms
- Score planning 600 syllables, 4 measured repetitions after one warm-up: old 196/193/305/208 ms, new 36/23/22/19 ms. Medians 202/22.5 ms (~9×). SHA-256 of every note start/duration/pitch was identical: ed885619a5f75a7aa12167601146c004d8eb3d172c2a7dbf7e620e6f560f548e.
- Audio editor: 24-second numerical DSP test signal, 12 transformed 2-second clips. Gain change on one clip: old 119/97/97/95 ms, new 22/19/16/14 ms. Median 97/17.5 ms (~5.5×). Final PCM SHA-256 identical: 2cf80387d1790a78744c37426d9ca345a3b6923470b834a836f7a7c166e95dd5.
- UI uses viewport virtualization, cached waveform background, and debounced project saves. Physical Android latency/memory not measured. No universal INP/LCP claim.
 
## How to reproduce
Compare the checked-in 0.20 commit c89359d04e0aacb9cb52ea97be5c2954b9175258 against this revision. Use the same browser and device/cache state; generate an isolated syllable, synthesize, change gain and pitch independently. The 0.21 engine reports elapsed and per-phase times in Project → Advanced settings. Use `node tests/performance.test.mjs`, `node tests/dsp-cache.test.cjs`, and the numeric DSP and score tests to verify invariants.

Second fast four-thread series: first 11751 ms, repeated 17 ms, gain 0.6 4 ms, pitch +1 1588 ms, pitch +2 1627 ms, gain 0.8 3 ms. Thus pitch-edit median over both fast series is ~1.56 s, versus original 11.51 s (about 7.4×). Gain-only edits happen in milliseconds and retain the actual waveform.

Third fast four-thread series (verified disk-cache fallback): first 11208 ms, repeat 15 ms, gain 10 ms and 3 ms, pitch 1501 ms and 1426 ms. Chrome reported QuotaExceededError for real binary model writes despite a large nominal Storage API estimate; the verified compressed-cache/network fallback completed successfully. Full persistent binary model storage is not validated on this environment. No claim is made that first-load time is solved.

Viewport check: 600 active notes, 30,277 px timeline, desktop viewport 801 px. The initial visible/overscan DOM had 37 note blocks. After horizontally scrolling to 8178 px, 57 blocks represented the corresponding area (7150–9950 px), not all 600. Portrait 320×640 and 390×844, landscape 800×360: no horizontal body overflow, usable score and tool menus verified. Audio editor cached granular transformations returned byte-identical PCM in tests.
