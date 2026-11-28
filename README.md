PNG squeeze entry
=================

Run with Node 22:

```
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

The defaults are `/input` and `/output`. The entry has no packages or runtime
dependencies outside `node:fs`, `node:path`, and `node:zlib`.

The encoder verifies chunk CRCs, the 1280 by 720 RGBA8 input header, and the
unfiltered source rows. It enumerates exact palette, grey, grey/alpha, RGB,
RGBA, and transparent-key representations where applicable. Palette trials
use frequency, luminance, and first-occurrence order, preserving all RGBA
values including RGB beneath zero alpha.

Filter candidates include each constant filter, signed minimum sum, distinct
adjacent pairs, byte entropy, and compression-guided selection using the
preceding 32 KiB. A level 6 screen narrows the search before level 9 strategy,
window, and memory sweeps. A custom deflater also tries a backwards shortest
path over match-length code boundaries, with two Huffman cost refinements.
Its hash-chain search is bounded, its maximum match distance is 32768, and
its dynamic Huffman blocks share one zlib stream. It is an approximation,
not an exhaustive optimal parser. Only an improving stream that inflates
exactly to its input is retained.

Before and after writing an output, an independent decoder reconstructs
every RGBA sample and compares it with the source. The original PNG is the
fallback. Search order and work limits are fixed; elapsed time does not
affect the encoded bytes.

Validation
----------

`node verify.mjs /root/makefun/png-squeeze` checks synthetic alpha, palette,
grey, transparent-key, and hidden-RGB cases with the contest decoder. It
also checks the custom deflate stream and scores all eight local outputs.
The test script uses the kit as an independent oracle; the entry does not.

The supplied `practice/reference/i001..i008/image.png` files are each
3,687,468 bytes, the size of the stored source PNGs. They are not compressed
reference results in this checkout. All local outputs beat those files,
but that comparison does not establish the requested 800-point goal.
Scores are reported separately using the actual floor and target values
from the supplied manifest. Practice images and generated outputs are
excluded from Git.

Final practice results (all pixel-exact):

| Instance | Bytes | Score |
| --- | ---: | ---: |
| i001 | 12,309 | 727.57 |
| i002 | 50,844 | 717.74 |
| i003 | 100,723 | 710.96 |
| i004 | 102,424 | 715.51 |
| i005 | 16,335 | 750.00 |
| i006 | 173,443 | 709.31 |
| i007 | 60,503 | 705.88 |
| i008 | 24,539 | 723.06 |

Mean score: 720.00. Two complete runs produced identical bytes. The timed
run took 31.96 seconds for all eight images on Node 22.22.2. A separate
uncontended run measured 1.48 to 5.35 seconds per instance.
