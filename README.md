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
use frequency, luminance, first-occurrence, and alpha-bucket/luminance order,
preserving all RGBA values including RGB beneath zero alpha. Byte-identical
representations are screened once.

Filter candidates include each constant filter, signed minimum sum, distinct
adjacent pairs, byte entropy, and compression-guided selection using the
preceding 32 KiB. Additional signed-sum filters double the contribution of
transparent bytes, or transparent/neighbor-equal bytes. These extra candidates
receive the same level 9 strategy, window, and memory sweeps as the original
per-form winner, which is retained independently of the new candidates.

The custom deflater records nearest-distance improvements across the 29 length
classes during a hash-chain walk capped at 128 links. Each position retains at
most six packed length/distance candidates, longest first and including the
nearest short match. A backwards DP compares every retained candidate and its
near-end lengths with a literal; it records the selected distance for both
frequency refinement and stream emission. Match comparisons use unaligned
32-bit reads and reuse valid prefixes from preceding matches. Maximum match
distance is 32768. This is a bounded approximation, not an exhaustive parser.
Only an improving stream that inflates exactly to its input is retained.

Candidates are ranked globally by their best zlib size, including palette and
transparency overhead. At most the best two receive optimal parsing. Streams
above 2,000,000 raw bytes receive one call to bound batch work; RGBA-sized
streams above 3,500,000 bytes use two cost refinements, others at most four.
The process also skips new optimal calls after cumulative custom-parser time
exceeds 30 seconds, retaining the best zlib result as its fallback.

Before and after writing an output, an independent decoder reconstructs
every RGBA sample and compares it with the source. The original PNG is the
fallback. Candidate order and normal work limits are fixed. The elapsed-time
failsafe can reduce search on an overloaded machine; both validated runs
remained below that threshold and produced identical bytes.

Validation
----------

`node verify.mjs /root/makefun/png-squeeze` checks synthetic alpha, 8-bit palette,
grey, transparent-key, and hidden-RGB cases with the contest decoder. The
oracle accepts only 8-bit palettes, so packed 1/2/4-bit palette fixtures are
checked separately against their known RGBA samples. The script also checks
custom deflate round trips, deterministic streams, and all eight local outputs.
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
| i001 | 12,163 | 734.78 |
| i002 | 50,519 | 721.68 |
| i003 | 101,236 | 707.79 |
| i004 | 99,279 | 734.48 |
| i005 | 16,335 | 750.01 |
| i006 | 169,225 | 724.48 |
| i007 | 59,812 | 713.05 |
| i008 | 24,539 | 723.07 |

Scores above use the requested formula `1000 * (2*s - bytes) / (1.5*s)` with
the supplied scale values, rather than the oracle's integer-rounded targets.
Mean score: 726.17 (baseline supplied with this iteration: 719.33). All eight
outputs are no larger than that baseline. Two complete runs produced identical
bytes and printed pixel-exact verification for every instance; total runtimes
were 48.993 and 51.779 seconds on Node 22.22.2.

The requested mean of 800 and the per-instance `bytes <= 0.72 * scale` goal
have **not** been achieved.
