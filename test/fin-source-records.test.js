'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const z=require('node:zlib'),P=require('../src/parasolid/partition'),X=require('../src/parasolid/xt');
const {auditFinSourceRecords}=require('../src/parasolid/fin-source-records');
const {CORPUS}=require('./helpers/common');

function fixture(year,prefix){
  const dir=CORPUS&&path.join(CORPUS,'test files online',year);
  const n=dir&&fs.existsSync(dir)&&fs.readdirSync(dir).find(x=>x.startsWith(prefix));
  return n&&path.join(dir,n);
}
function ordinary(file){
  const codec={inflate:z.inflateSync,inflateRaw:z.inflateRawSync};
  const streams=P.streams(fs.readFileSync(file),codec);
  const keys=Object.keys(streams).filter(n=>/^(?:Contents\/)?(?:Config-0-)?Partition$/.test(n));
  assert.equal(keys.length,1);
  const b=P.sections(streams[keys[0]],0,codec);
  assert.ifError(b.error);
  assert.equal(b.out[0].kind,'partition');
  return Buffer.from(b.out[0].body);
}
function context(bytes){
  const p=X.parse(bytes,true),byId=new Map(p.nodes.map(n=>[n.index,n]));
  assert.ifError(p.error);
  function raw(id,key){
    const n=byId.get(id),s=p.spans.find(s=>s.node===id&&s.label===n.name+'.'+key);
    assert(s);
    return {value:n.values[key],rawHex:bytes.subarray(s.start,s.end).toString('hex')};
  }
  return {p,byId,raw};
}
function edgeAt(bytes,i){const row=auditFinSourceRecords(bytes).find(e=>e.edge===i);assert.equal(row?.state,'linked');return row;}

const elbow=fixture('2010','065f38b0');
test('literal nonexact trim keeps both source vertex identities and archived XYZ',
  {skip:!elbow&&'requires the online corpus'},()=>{
    const b=ordinary(elbow),original=Buffer.from(b),edge=edgeAt(b,93),{byId,raw}=context(b);
    const tr=edge.traces.find(x=>x.fin===71),peer=edge.traces.find(x=>x.fin!==71),s=tr.source;
    assert.equal(s.state,'bounded');
    assert.deepEqual(s.trimParameters,['parm_1','parm_2'].map(k=>raw(tr.trim,k)));
    assert.deepEqual(s.trimXYZ,['point_1','point_2'].map(k=>raw(tr.trim,k)));
    for(const [k,f] of [['own',tr.fin],['reciprocal',peer.fin]]){
      const a=s.vertices[k];
      assert.equal(a.vertex,byId.get(f).values.vertex);
      assert.deepEqual(a.xyz,raw(a.point,'pvec'));
    }
    assert(s.trimXYZ[0].rawHex!==s.vertices.reciprocal.xyz.rawHex&&
           s.trimXYZ[1].rawHex!==s.vertices.own.xyz.rawHex);
    assert.deepEqual(s.senses,{fin:tr.finSense,trim:tr.trimSense,sp:tr.basisSense,uv:raw(tr.parameterCurve,'sense').value});
    assert.equal(tr.domain.own.relation,'within');
    assert.deepEqual(b,original);
  });

test('one missing vertex preserves trim words without inventing an endpoint',
  {skip:!elbow&&'requires the online corpus'},()=>{
    const b=ordinary(elbow),{p}=context(b);
    const field=p.spans.find(s=>s.node===71&&s.label==='FIN.vertex');
    assert.equal(field.end-field.start,2);
    b.writeInt16BE(1,field.start);
    const row=edgeAt(b,93);
    for(const t of row.traces){
      assert.equal(t.source.state,'unsupported-vertex-binding');
      assert.equal(t.source.vertices,undefined);
      assert.equal(t.source.trimXYZ.length,2);
    }
    const peer=row.traces.find(t=>t.fin!==71);
    const second=p.spans.find(s=>s.node===peer.fin&&s.label==='FIN.vertex');
    assert.equal(second.end-second.start,2);
    b.writeInt16BE(1,second.start);
    for(const t of edgeAt(b,93).traces){
      assert.equal(t.source.state,'vertexless');
      assert.deepEqual(t.source.vertices,{own:null,reciprocal:null});
      assert.equal(t.source.trimXYZ.length,2);
    }
  });

for(const [file,i] of [[fixture('2024','2300f35c'),3055],[fixture('2013','f666f342'),3287]]){
  test('finite-trace counterexample '+i+' retains both records, no shared-curve verdict',
    {skip:!file&&'requires the online corpus'},()=>{
      const b=ordinary(file),{byId,raw}=context(b),r=edgeAt(b,i);
      assert.equal(byId.get(i).values.curve,0);
      assert(r.traces[0].trim!==r.traces[1].trim);
      assert(r.traces[0].basis!==r.traces[1].basis);
      assert.equal(r.curve,undefined);
      for(const t of r.traces){
        assert.equal(t.domain.own.relation,'within');
        assert.equal(t.source.state,'bounded');
        assert.deepEqual(t.source.trimXYZ,['point_1','point_2'].map(k=>raw(t.trim,k)));
      }
    });
}
