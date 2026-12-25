#!/usr/bin/env python3
"""Gate for CI simulator screenshots (build 17 NO-GO).

The seeded-reader step used to screenshot with `|| true` and
upload whatever existed, so a missing/blank/library screenshot
still passed. This checker fails the job unless:

- every expected screenshot exists and is a non-empty PNG;
- the seeded reader shots (converted to BMP by sips in the
  workflow, so this stays stdlib-only) decode, are Duo-sized,
  and are not blank (sampled color diversity + non-modal
  pixel fraction);
- each seeded reader shot differs substantially from the
  empty-library shot of the same display;
- the reopen shots — taken after terminating and relaunching
  the app and opening books://open/sanguo (re-validation
  NO-GO) — also differ from the empty library AND match the
  first seeded shot closely. A consent sheet differs from
  the library just as a reader does, so the first shot alone
  cannot distinguish them; but a sheet means nothing was
  installed, so after relaunch books://open/sanguo lands on
  the library, which neither differs from the empty library
  nor matches the sheet. Only a real installed reader
  reproduces itself across the relaunch.

It cannot OCR ruby glyphs; ruby evidence is the combination
of this reader screenshot, the HTTP log showing the pinyin
layer was fetched, and validate.py's ruby merge/render
fixtures. Simulator evidence only, never a device verdict.

Usage: check-sim-shots.py <sim-shots-dir>
Expects iPhone-Duo-display{1,3}.png (library),
sanguo-reader-display{1,3}.png (seeded reader) and
sanguo-reopen-display{1,3}.png (reader after relaunch +
books://open/sanguo), each with a .bmp twin for the diffs.
"""
import os, struct, sys
from collections import Counter

MIN_W, MIN_H = 1000, 1400          # Duo folded LCD is 1398x2034
MIN_COLORS = 24                    # sampled unique colors
MIN_NONMODAL = 0.02                # text/chrome over background
MIN_DIFF = 0.05                    # reader vs empty library
MAX_REOPEN_DIFF = 0.03             # reopen vs first reader shot
SAMPLE_STEP = 7                    # pixels; ~80k samples/shot


def fail(msg):
    print(f"::error::sim-shot gate: {msg}")
    sys.exit(1)


def read_bmp(path):
    """24/32-bit uncompressed BMP -> (w, h, sampled RGB tuples)."""
    data = open(path, "rb").read()
    if len(data) < 54 or data[:2] != b"BM":
        fail(f"{path} is not a BMP ({len(data)} bytes)")
    offset = struct.unpack_from("<I", data, 10)[0]
    header = struct.unpack_from("<I", data, 14)[0]
    if header < 40:
        fail(f"{path}: unsupported BMP header {header}")
    w, h = struct.unpack_from("<ii", data, 18)
    planes, bpp = struct.unpack_from("<HH", data, 26)
    compression = struct.unpack_from("<I", data, 30)[0]
    if planes != 1 or bpp not in (24, 32) or compression != 0:
        fail(f"{path}: unsupported BMP planes={planes} bpp={bpp} "
             f"compression={compression}")
    height = abs(h)
    row = ((bpp * w + 31) // 32) * 4
    need = offset + row * height
    if len(data) < need:
        fail(f"{path}: truncated BMP ({len(data)} < {need})")
    step = bpp // 8
    samples = []
    total = w * height
    for i in range(0, total, SAMPLE_STEP):
        x, y = i % w, i // w
        # BMP rows are bottom-up unless height is negative.
        src_y = y if h < 0 else height - 1 - y
        at = offset + src_y * row + x * step
        b, g, r = data[at], data[at + 1], data[at + 2]
        samples.append((r, g, b))
    return w, height, samples


def check_png(path):
    if not os.path.exists(path):
        fail(f"missing screenshot {path}")
    data = open(path, "rb").read(8)
    if len(data) < 8 or data != b"\x89PNG\r\n\x1a\n":
        fail(f"{path} is not a PNG")
    if os.path.getsize(path) < 10000:
        fail(f"{path} suspiciously small "
             f"({os.path.getsize(path)} bytes)")


def diff_frac(a, b):
    diff = sum(1 for x, y in zip(a, b)
               if sum(abs(p - q) for p, q in zip(x, y)) > 60)
    return diff / min(len(a), len(b))


def check_reader_shot(display, label, w, h, samples,
                      library, lw, lh):
    if (w, h) != (lw, lh):
        fail(f"display{display}: {label} shot {w}x{h} != "
             f"library {lw}x{lh}")
    if w < MIN_W or h < MIN_H:
        fail(f"display{display}: {label} shot {w}x{h} "
             f"below Duo size floor {MIN_W}x{MIN_H}")
    colors = Counter(samples)
    modal = colors.most_common(1)[0][1] / len(samples)
    if len(colors) < MIN_COLORS:
        fail(f"display{display}: {label} shot near-blank "
             f"({len(colors)} sampled colors)")
    if 1 - modal < MIN_NONMODAL:
        fail(f"display{display}: {label} shot blank "
             f"(non-modal fraction {1 - modal:.4f})")
    frac = diff_frac(samples, library)
    if frac < MIN_DIFF:
        fail(f"display{display}: {label} shot matches the "
             f"empty library (diff fraction {frac:.4f}) — "
             f"reader never opened (consent sheet / failed "
             f"install)?")
    return len(colors), 1 - modal, frac


def main():
    shots = sys.argv[1] if len(sys.argv) > 1 else "sim-shots"
    for display in (1, 3):
        for name in (f"iPhone-Duo-display{display}",
                     f"sanguo-reader-display{display}",
                     f"sanguo-reopen-display{display}"):
            check_png(os.path.join(shots, name + ".png"))
        lw, lh, library = read_bmp(os.path.join(
            shots, f"iPhone-Duo-display{display}.bmp"))
        rw, rh, reader = read_bmp(os.path.join(
            shots, f"sanguo-reader-display{display}.bmp"))
        ow, oh, reopen = read_bmp(os.path.join(
            shots, f"sanguo-reopen-display{display}.bmp"))
        colors, nonmodal, frac = check_reader_shot(
            display, "seeded reader", rw, rh, reader,
            library, lw, lh)
        ocolors, ononmodal, ofrac = check_reader_shot(
            display, "reopen reader", ow, oh, reopen,
            library, lw, lh)
        # The relaunch+open phase is what distinguishes a
        # reader from a consent sheet: only an installed book
        # reproduces the same reader after relaunch.
        match = diff_frac(reopen, reader)
        if match > MAX_REOPEN_DIFF:
            fail(f"display{display}: reopen shot does not "
                 f"match the seeded shot (diff fraction "
                 f"{match:.4f} > {MAX_REOPEN_DIFF}) — first "
                 f"shot was a consent sheet or the book did "
                 f"not survive relaunch?")
        print(f"display{display}: {rw}x{rh}, {colors} colors, "
              f"non-modal {nonmodal:.3f}, library diff "
              f"{frac:.3f}; reopen {ocolors} colors, "
              f"non-modal {ononmodal:.3f}, library diff "
              f"{ofrac:.3f}, reader match diff {match:.4f}")
    print("sim-shot gate: PASS")


if __name__ == "__main__":
    main()
