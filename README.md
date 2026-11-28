PNG squeeze entry
=================

Lossless PNG optimizer using only Node 22 built-ins.

```
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

The defaults are `/input` and `/output`. Every written PNG is independently
parsed, CRC-checked, unfiltered, and expanded to RGBA, then compared with its
source before and after writing. Hidden RGB beneath transparent pixels is
preserved. An invalid candidate falls back to the original PNG.

Search and deterministic limits
-------------------------------

Representations include exact palettes, grey, grey/alpha, RGB, RGBA, and
transparent keys. Palette orderings and all five PNG row filters feed the
filter heuristics. Initial level-6 screening compresses unfiltered rows,
minimum-sum, distinct-pair, and entropy variants, removing identical streams.
Dense grey and RGBA representations also receive compression-guided row
selection. The global screening winner receives three level-9 trials:
default and filtered strategies with memory level 9, and default with memory
level 5. Other candidates remain eligible to win.

Only the best zlib candidate can receive custom optimal parsing. It is skipped
when its complete PNG is at most 0.60 times the supplied instance scale, or
when its zlib stream is at most `max(30000, rawLength * 0.025)` bytes. No practice
winner meets the 0.60 scale threshold. The sparsity threshold skips i001,
i002, i005, i007, and i008, where measured custom parses did not improve zlib.
The smallest practice raw stream is 922,320 bytes, so a 900 KB raw-stream
cutoff would disable all eight custom parses.

The custom deflater uses unaligned 32-bit prefix/extension comparisons and
hash chains capped at 128 links for the first 200,000 bytes, then 24 links.
A preceding match is reused directly when its source remains the nearest
chain entry and extends to the maximum length. Each position retains at most
six length/distance endpoints. Backwards DP uses at most three frequency
refinements with exact frequency convergence as an early exit. Hash chains,
matches, choices, and DP costs reuse scratch arrays across blocks and instances.
Dense streams use 64 KiB blocks below one million raw bytes, otherwise 256 KiB;
direct calls to the exported parser default to a whole-stream block.
An improving custom stream is accepted only after an exact inflate comparison.

Two worker threads process fixed, alternating partitions of sorted input IDs.
Each worker reuses its own scratch arrays, and the parent reports results
in sorted order after both finish. All search decisions use fixed counts,
byte sizes, or content. Elapsed time is used only for reporting. Scheduling
does not change the output bytes.

Profiling
---------

The initial `node --cpu-prof` batch took 109.742 seconds on this host with
optimal disabled. Top self samples were synchronous zlib (76.8%), row
filtering (10.0%), representation building (3.3%), RGBA decoding (2.4%),
optimizer bookkeeping (2.0%), and garbage collection (1.4%). Zlib samples
were 75.751 seconds in candidate trials, 8.679 seconds in row brute filtering,
and only 0.117 seconds elsewhere, including inflate validation.

The initial enabled profile took 144.653 seconds: zlib accounted for 86.884
seconds and optimal parsing for 34.376 seconds. Within optimal, match-chain
walking/bookkeeping and DP transitions dominated; Huffman construction was
minor. These measurements motivated narrowing the zlib sweep, avoiding
unproductive parses, and using fixed worker partitions alongside parser
changes. Profiles are in `/tmp/png-{baseline,optimal}.cpuprofile` for this
session; they are not runtime dependencies.

Validation
----------

`node verify.mjs /path/to/png-squeeze` checks synthetic alpha, palettes, grey,
transparent keys, and hidden RGB against the contest decoder. Packed 1/2/4-bit
palettes are compared separately with known RGBA samples because the oracle
accepts only 8-bit palettes. Custom-deflate fixtures check round trips,
deterministic streams, multiple blocks, short tails, and scratch reuse.
The script also validates all eight outputs with the independent decoder.

| Instance | Bytes |
| --- | ---: |
| i001 | 12,309 |
| i002 | 51,245 |
| i003 | 99,830 |
| i004 | 100,036 |
| i005 | 16,335 |
| i006 | 171,777 |
| i007 | 60,581 |
| i008 | 24,539 |
| Total | 536,652 |

Mean score: 722.54 using `1000 * (2*s - bytes) / (1.5*s)` and the supplied
scales. This saves 17,316 bytes over HEAD 81c194d. Per-instance regressions
against the older top-2 optimal results are accepted under the requested
540,000-byte total limit. The 800-point goal has not been achieved.

The final batches took 27.994 and 30.502 seconds. Both printed pixel-exact OK
for all eight instances, and recursive output-tree comparison found identical
bytes. The final serial outputs also match the worker outputs. Runtime depends
on available CPU resources; the entry uses two worker threads.
The independent decoder suite, packed-palette fixtures, and custom parser
round-trip/determinism checks all passed with `node verify.mjs`.
