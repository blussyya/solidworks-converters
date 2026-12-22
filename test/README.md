# Tests

```sh
npm test                 # everything
node test/run.js samples # only files whose name contains "samples"
```

`samples.test.js`, `web.test.js`, `fit.test.js`, `display-cycles.test.js` and the fuzz half of
`inflate.test.js` run from a fresh clone.
Everything else checks the readers against the **research corpus**: 73 `.SLDPRT` files plus
SolidWorks' own STEP, STL, X_T and X_B exports of the 49 purpose-built models. The corpus lives
in the dump repository, not here:

```sh
git clone https://github.com/blussyya/sldprt-research-dump ../sldprt-research-dump
npm test
```

The tests look for the corpus in `$SLDPRT_CORPUS`, then in `../sldprt-research-dump`. Without it,
corpus tests are reported as skipped, not passed.

| file | what it holds the code to |
|---|---|
| `samples.test.js` | Face counts, surface tags, closed meshes, B-rep census, ID join, STL/STEP validity, corruption controls, every CLI command — on `samples/` |
| `display.test.js` | Golden output for all 73 files; 25 SW2011 files / 145 faces and 45 modern / 1,414 faces with SolidWorks' face counts; browser = Node decompression; empty-edge-table rule; container CRC on every stream |
| `convert.test.js` | The 13 controlled cubes against SolidWorks' STL and STEP: closed meshes, exact bounding boxes and planar volumes, no dangling STEP references |
| `parasolid.test.js` | All 98 X_T/X_B exports and 49 embedded partitions parse to the terminator with 0 graph-check failures; C00 is exactly the 10 mm cube; 21 original parts; display IDs and tags join the native body on 1,414/1,414 faces |
| `brep-step.test.js` | The native body against SolidWorks' `model.step` on all 49 controlled models (EXP-075), plus 20 mutations that must be caught |
| `step-write.test.js` | Our exact STEP reads back as the body and holds the same volume as SolidWorks' STEP on all 49; closed-form volumes; real parts are exact or fall back to the mesh for a stated reason |
| `blast.test.js` | The PKWARE implode decoder against zlib's reference stream, plus malformed input |
| `inflate.test.js` | `src/inflate.js` against Node's zlib |
| `web.test.js` | Viewer worker in an isolated context; server serves every asset |
| `fit.test.js` | The curve fitter's dense check (a bump between the cheap samples, the error when rounds run out), SP_CURVE ends against edge and vertex tolerances, the exact mixed derivative of a B-spline extension, the swept extension past an open section |
| `display-cycles.test.js` | Boundary cycles on a synthetic cylinder band with a seam (one cycle, the seam walked on both sides) and without one (two rings) |

`fixtures/display-golden.json` is the SHA-256 of every file's complete display parse as produced
by `parser/v0.3`. If a change alters any parse, the golden test names the file. Regenerate it
only when the change is intended, and say why in the commit.


## Native-only source controls

Run `node test/run.js native-no-display` with `SLDPRT_CORPUS` set to the research
corpus and `SLDPRT_NATIVE_CONTROLS` set to a local directory of authorized fixtures.
For the two ordinary-primary files, use `<full-SHA-256>.sldprt` names from
`native-no-display.test.js`. The tests do not fetch or bundle those files.
The archived LocalBodies control is found through `SLDPRT_CORPUS`.
Absent corpora skip their tests; the wrong file in a configured path fails the hash check.

[EXP2356][routes] pins the source routes and topology. [EXP2372][volumes]
bounds the native volumes. The test separately checks the exported STL for closure,
nonzero triangle area and genus. It reads exact STEP back into the converter and
checks the volume interval. It does not compare SolidWorks STL bytes.

[routes]: https://github.com/blussyya/sldprt-research-dump/blob/035ab2c39ecb8eb572e7f0ed76eaa7f4f1f4af51/knowledge/evidence/scripts/EXP2356/EXP2356.md
[volumes]: https://github.com/blussyya/sldprt-research-dump/blob/2597131e3fe375260c84d3b4d27bf34ec157cb5b/knowledge/evidence/scripts/EXP2372/EXP2372.md
