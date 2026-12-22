'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const S = require('../src');
const H = require('../src/container/history');
const selector = require('../src/parasolid/select');
const {CORPUS, iR, iZ, sha256} = require('./helpers/common');

const P = S.parasolid.partition;
const codec = {inflateRaw: iR, inflate: iZ};
const cfg = 'Contents/Config-0-Partition';
const nativeFixtures = process.env.SLDPRT_NATIVE_CONTROLS;
const archive = CORPUS && path.join(CORPUS, 'test files online', '2024', 'f750218b_612-00002.SLDPRT');

// Sources: EXP2356 for body selection and topology, EXP2372 for volumes (mm³).
const cases = [
  {sha: 'd472197d490e06b5c0e1762edc542b21be3e197cbd2b5fddc10df64dce6ece84', code: 9000,
    primary: 'c4a61d7243bb76728123f57d4099f8ba2e90ced0e073732e8c1541fd9279a290',
    body: 2, faces: 4, lines: 0, circles: 4, vertices: 0, handles: 1,
    volume: [7284.567965, 7284.567966]},
  {sha: '5a8321d39ac4b6dc30743c71978033350991b5852298b072229c36caa9582581', code: 10000,
    primary: 'fe6b04735c38557ad6485b4340c044505735319bb4e4358222c0b99ab4deb7f0',
    body: 2, faces: 23, lines: 12, circles: 26, vertices: 8, handles: 9,
    volume: [56002.936802, 56002.936803]},
  {sha: 'f750218be54266533bbbaee8602ac18973248c67417ca10b5fa55120149ce025', code: 17000,
    primary: '2f6a1f3b1cc11f5a0ce9fa5539e9af94beeab055bc5061ec06ddefe8eecfe5fe',
    local: 'a28d3dd6d98b2614140344978176a0775aae94cc62d5e2731c7c01024e43a214',
    body: 1, faces: 6, lines: 12, circles: 0, vertices: 8, handles: 0,
    volume: [50, 50.000001]}
];

function pinned(bytes, digest) {
  assert.equal(sha256(bytes), digest, 'fixture SHA-256 differs');
}

function noDisplay(raw, streams) {
  assert(!Object.keys(streams).some(k => /displaylist/i.test(k)), 'fixture names a DisplayList');
  assert.equal(S.parse(raw).faces.length, 0, 'fixture has a readable display mesh');
}

const nodes = (out, type) => out.nodes.filter(n => n.name === type);
const hasGeometry = out => nodes(out, 'BODY').length || nodes(out, 'FACE').length;
function selected(raw, ref) {
  const all = P.streams(raw);
  noDisplay(raw, all);
  assert.equal(H.saved(Object.keys(all), n => all[n]).version, ref.code);
  const first = P.extractPrimary(raw, all);
  assert.deepEqual(first.candidates, [cfg]);
  pinned(first.inner, ref.primary);
  const primary = S.parasolid.xt.parse(first.inner, true);
  assert.equal(primary.error, null);
  const read = S.readBrep(raw);
  assert.equal(read.parsed.error, null);
  assert.equal(read.configuration.name, cfg);
  assert.notEqual(read.configuration.by, 'display');
  assert.deepEqual(read.graph.errors, []);
  assert.equal(nodes(read.parsed, 'BODY').length, 1);
  assert.equal(nodes(read.parsed, 'FACE').length, ref.faces);
  const body = nodes(read.parsed, 'BODY')[0];
  assert.equal(body.values.body_type, 1);
  if (!ref.local) {
    assert.equal(nodes(primary, 'BODY')[0]?.index, ref.body);
    assert.equal(body.index, ref.body);
    assert.equal(read.source, cfg);
    assert.equal(read.kind, 'partition');
  } else {
    assert.equal(hasGeometry(primary), 0, 'ordinary primary is empty for this fixture');
    const local = all['Config-0-FeatureBodies/LocalBodies'];
    const section = P.sections(local, 44, codec);
    assert.equal(section.error, null);
    assert.equal(section.out.length, 1);
    pinned(section.out[0].body, ref.local);
    const parsed = S.parasolid.xt.parse(section.out[0].body, true);
    assert.equal(parsed.error, null);
    assert.deepEqual(nodes(parsed, 'BODY').map(n => n.index), [ref.body]);
    // The archive uses the same atom and membership before and after merge reindexing.
    for (const [result, owner] of [[parsed, ref.body], [read.parsed, body.index]]) {
      const byId = new Map(result.nodes.map(n => [n.index, n]));
      const attrs = new Map(result.nodes.filter(a => a.type === 81 && a.values.owner === owner).map(a => {
        const name = byId.get(byId.get(a.values.definition)?.values.identifier)?.values.string;
        const values = a.values.fields.map(i => byId.get(i)).filter(n => n?.type === 82);
        return [name, values.flatMap(n => n.values.values)];
      }));
      assert.deepEqual(attrs.get('ATOM_ID_2001'), [101]);
      assert.deepEqual(attrs.get('BODY_IN_LIGHTWEIGHT_PERM'), [1]);
    }
    assert.equal(nodes(parsed, 'FACE').length, ref.faces);
    assert.equal(read.source, cfg + ' + 1 LocalBodies');
    assert.equal(read.kind, 'partition + local');
    const indexShift = Math.max(...primary.nodes.map(n => n.index));
    assert.equal(body.index - indexShift, ref.body);
  }
  return S.brep.model(read.parsed);
}

function topology(model, ref) {
  assert.equal(model.faces.length, ref.faces);
  assert.equal(model.vertices.size, ref.vertices);
  assert.equal(model.bodies.length, 1);
  assert.equal(model.bodies[0].type, 'solid');
  const region = model.bodies[0].regions.filter(r => r.type === 'solid');
  assert.equal(region.length, 1);
  assert.equal(region[0].shells.length, 1);

  const uses = new Map();
  for (const f of model.faces) for (const loop of f.loops) for (const c of loop.coedges) {
    const n = uses.get(c.edge) || [0, 0];
    n[Number(c.sense)]++;
    uses.set(c.edge, n);
  }
  assert.equal(uses.size, model.edges.size);
  assert.equal(model.edges.size, ref.lines + ref.circles);
  for (const [id, n] of uses) assert.deepEqual(n, [1, 1], 'edge ' + id + ' is not reciprocal');
  for (const [type, count] of [['line', ref.lines], ['circle', ref.circles]]) {
    assert.equal([...model.edges.values()].filter(e => e.curve.type === type).length, count);
  }
}

function bounds(points) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of points) for (let j = 0; j < 3; j++) {
    assert(Number.isFinite(p[j]));
    lo[j] = Math.min(lo[j], p[j]);
    hi[j] = Math.max(hi[j], p[j]);
  }
  return {lo, hi};
}

function sourceBounds(model) {
  const points = [...model.vertices.values()].map(v => v.p.slice());
  for (const e of model.edges.values()) {
    const c = e.curve;
    if (c.type === 'line') continue;
    // EXP2356 proves whole turns for these vertexless circles.
    assert.equal(c.type, 'circle');
    assert.equal(e.v, null);
    const extent = c.n.map((v, j) => c.r * Math.hypot(c.n[(j + 1) % 3], c.n[(j + 2) % 3]));
    points.push(c.c.map((v, j) => v - extent[j]), c.c.map((v, j) => v + extent[j]));
  }
  return bounds(points); // metres
}

const sub = (p, q) => p.map((x, i) => x - q[i]);
function stlGeometry(buf, ref) {
  const n = buf.readUInt32LE(80);
  assert(n > 0);
  assert.equal(buf.length, 84 + 50 * n);
  const ids = new Map(), pairs = new Map(), adj = [], points = [];
  let vol = 0;
  for (let i = 0; i < n; i++) {
    const at = 84 + 50 * i;
    const p = Array.from({length: 3}, (_, j) =>
      Array.from({length: 3}, (_, k) => buf.readFloatLE(at + 12 + 12 * j + 4 * k)));
    const v = p.map(q => {
      const s = q.join(',');
      if (!ids.has(s)) { ids.set(s, ids.size); adj.push([]); points.push(q); }
      return ids.get(s);
    });
    for (let j = 0; j < 3; j++) {
      const a = v[j], b = v[(j + 1) % 3], key = [Math.min(a, b), Math.max(a, b)].join(',');
      const degree = pairs.get(key) || [0, 0];
      degree[Number(a > b)]++;
      pairs.set(key, degree);
      adj[a].push(b); adj[b].push(a);
    }
    const [x, y, z] = sub(p[1], p[0]), [a, b, c] = sub(p[2], p[0]), cross = [y * c-z * b, z * a-x * c, x * b-y * a];
    assert(Math.hypot(...cross) > 0, 'zero-area binary STL record');
    const normal = [0, 1, 2].map(j => buf.readFloatLE(at + 4 * j));
    assert(Math.abs(Math.hypot(...normal) - 1) < 1e-6);
    assert(cross.reduce((s, k, j) => s + k * normal[j], 0) > 0, 'normal opposes the face winding');
    vol += sub(p[0], points[0]).reduce((s, k, j) => s + k * cross[j], 0) / 6;
  }
  for (const n of pairs.values()) assert.deepEqual(n, [1, 1], 'binary STL edge does not close');
  const seen = new Set([0]), todo = [0];
  for (let i = 0; i < todo.length; i++) for (const v of adj[todo[i]]) {
    if (!seen.has(v)) { seen.add(v); todo.push(v); }
  }
  assert.equal(seen.size, ids.size, 'STL has more than one component');
  assert.equal(ids.size - pairs.size + n, 2 - 2 * ref.handles, 'STL genus differs');
  return {n, vol, ...bounds(points)}; // mm, mm³
}

function inVolume(v, ref) {
  assert(v >= ref.volume[0] - 1e-9 && v <= ref.volume[1] + 1e-9,
    'volume ' + v + ' mm³ is outside the source witness');
}

function run(raw, ref, t) {
  pinned(raw, ref.sha);
  const counters = {calls: 0};
  const choose = selector.choose;
  selector.choose = (...args) => { counters.calls++; return choose(...args); };
  try {
    const model = selected(raw, ref);
    topology(model, ref);
    const b = sourceBounds(model), v = S.volume(raw);
    assert.deepEqual(v.unsupported, []);
    inVolume(v.volume * 1e9, ref);
    if (ref.code === 9000) {
      // EXP2359: the tube's label and owning caps independently agree on 5 mm.
      assert(Math.abs(1000 * (b.hi[2] - b.lo[2]) - 5) < 1e-12);
    }
    const mesh = S.meshModel(raw);
    assert.match(mesh.source, /^B-rep tessellation/);
    const stl = stlGeometry(S.toSTL(raw), ref);
    assert.equal(stl.n, mesh.triangleCount);
    for (const k of ['lo', 'hi']) for (let j = 0; j < 3; j++) {
      assert(Math.abs(1000 * b[k][j] - stl[k][j]) <= 0.01001, 'STL box differs from metre source after mm conversion');
    }
    const mid = (ref.volume[0] + ref.volume[1]) / 2;
    assert(Math.abs(stl.vol - mid) < mid * (ref.circles ? 0.004 : 1e-7), 'STL signed volume differs');
    const {text, report} = S.toSTEP(raw);
    assert.equal(report.mode, 'exact');
    assert.equal(report.bodies, 1);
    assert.equal(report.nativeFaces, ref.faces);
    for (const k of ['fittedCurves', 'fittedSurfaces', 'pcurveEdges']) assert.equal(report[k], 0);
    assert.equal(report.exactEdges, ref.lines + ref.circles);
    const round = S.step.read(text);
    assert.equal(round.faces.length, report.faces);
    assert.equal(round.unit, 'm');
    const rv = S.brep.volume(round);
    assert.deepEqual(rv.unsupported, []);
    inVolume(rv.volume * 1e9, ref);
    assert.equal(counters.calls, 0, 'display configuration selector was called');
    t.diagnostic(ref.faces + ' native faces, ' + stl.n + ' STL triangles, ' + v.volume * 1e9 + ' mm³');
  } finally {
    selector.choose = choose;
  }
}

for (const ref of cases) {
  const id = ref.sha.slice(0, 8), label = ref.local ? 'archive LocalBodies' : 'ordinary primary';
  const f = ref.local ? archive : nativeFixtures && path.join(nativeFixtures, ref.sha + '.sldprt');
  const skip = ref.local ? (!f || !fs.existsSync(f)) && 'archive fixture absent (set SLDPRT_CORPUS)'
    : !f && 'external fixture directory absent (set SLDPRT_NATIVE_CONTROLS)';
  test(id + ' ' + label + ': native geometry and exported STL/STEP', {skip}, t => run(fs.readFileSync(f), ref, t));
}

test('a known display fixture cannot enter the native-only control set', () => {
  const p = path.join(__dirname, '..', 'samples', 'sw2022', 'C00_cube_10mm.SLDPRT');
  const raw = fs.readFileSync(p);
  assert.throws(() => pinned(raw, cases[0].sha), /fixture SHA-256 differs/);
  assert.throws(() => noDisplay(raw, P.streams(raw)), /names a DisplayList/);
});
