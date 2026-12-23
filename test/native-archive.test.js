'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {deflateSync}=require('node:zlib'),S=require('../src'),P=S.parasolid.partition;
const {CORPUS,needsCorpus}=require('./helpers/common');
const {walk}=require('./helpers/corpus');
const {compare}=require('../src/brep/compare'),native=require('../src/brep/native');
const {fromNative}=require('../src/step/export');
const T=require('../src/brep/tessellate'),R=require('../src/brep/procedural'),Split=require('../src/brep/split');
const partition='Contents/Config-0-Partition',local='Config-0-FeatureBodies/LocalBodies';
const original=key=>{
  const dir=path.join(CORPUS,'test files online');
  const file=walk(dir).find(k=>path.basename(k).startsWith(key+'_'));
  assert.ok(file,key);
  return fs.readFileSync(file);
};
const guarded=all=>P.assembleStrict(all,partition,undefined,{});

function pack(body){
  const z=deflateSync(body),b=Buffer.alloc(36+z.length);
  b.writeUInt32LE(b.length-4,0);Buffer.from(P.GUID).copy(b,4);
  b.writeUInt32LE(body.length,20);b.writeUInt32LE(z.length,24);z.copy(b,28);
  return b;
}
function editLocal(all,fn){
  const b=Buffer.from(all[local]),p=b.indexOf(Buffer.from(P.GUID))-4;
  const [f]=P.sections(b,p).out,body=Buffer.from(f.body),q=S.parasolid.xt.parse(body,true);
  fn(body,q);
  const packed=pack(body),prefix=Buffer.from(b.subarray(0,p));
  prefix.writeUInt32LE(packed.length+1,p-5);
  return {...all,[local]:Buffer.concat([prefix,packed])};
}
const field=(q,node,label)=>q.spans.find(s=>s.node===node.index&&s.label===node.name+'.'+label);

test('strict archive routes one planar solid and keeps metres through STEP and STL',needsCorpus,()=>{
  const raw=original('f750218b'),all=P.streams(raw);
  assert.equal(S.parse(raw).faces.length,0);
  const r=guarded(all);
  assert.equal(r.kind,'archive local');
  assert.equal(r.source,local);
  assert.deepEqual(r.sourceProof,{body:1,atom:101,member:1,faces:6,section:0,offset:44,
    emptyPrimary:partition,checkedEmptyHistoryStages:1,unresolvedNonGeometryPointers:15});
  assert.deepEqual(S.parasolid.topology(r.parsed).errors,[]);
  const M=native.build(r.parsed);
  assert.equal(M.bodies.length,1);assert.equal(M.edges.size,12);assert.equal(M.vertices.size,8);
  const step=fromNative(M);
  const roundTrip=S.step.read(step.text);
  const diff=compare(M,roundTrip);
  assert.equal(diff.pass,true,diff.problems.join('\n'));
  assert.equal(diff.deviation.vertex,0);
  assert.equal(diff.deviation.edge,0);
  assert.equal(diff.deviation.surface,0);
  const mesh=T.tessellate(Split.split(R.resolve(M)));
  const check=T.check(mesh);
  assert.deepEqual([check.triangles,check.vertices,check.openEdges,check.repeatedEdges],[12,8,0,0]);
  assert.ok(Math.abs(check.volume*1e9-50)<1e-11);
  const stl=Buffer.from(S.convert.toSTLBinary(T.toMeshModel(mesh),{scale:1000}));
  const verts=Array.from({length:36},(_,i)=>Array.from({length:3},(_,axis)=>stl.readFloatLE(84+50*Math.floor(i/3)+12+12*(i%3)+4*axis)));
  assert.deepEqual([0,1,2].map(j=>[Math.min(...verts.map(p=>p[j])),Math.max(...verts.map(p=>p[j]))]),[[-5,5],[-5,5],[0,0.5]]);
  assert.deepEqual(S.toSTL(raw),stl);
});
test('strict archive refuses competing and unscoped sources',needsCorpus,()=>{
  const all=P.streams(original('f750218b'));
  assert.throws(()=>guarded({...all,LocalBodies:all[local]}),/competing/);
  assert.throws(()=>guarded({...all,['Contents/'+local]:all[local]}),/competing/);
  const stale={...all,'Config-1-FeatureBodies/LocalBodies':all[local]};delete stale[local];
  assert.throws(()=>guarded(stale),/no checked same-configuration archive/);
  const extra=Buffer.from(all[local]);extra.writeUInt32LE(2,0);
  assert.throws(()=>guarded({...all,[local]:extra}),/one named/);
  const b=Buffer.from(all[local]);const p=b.indexOf(Buffer.from(P.GUID))-4,more=Buffer.concat([b,b.subarray(p)]);
  more.writeUInt32LE(more.length-p+1,p-5);
  assert.throws(()=>guarded({...all,[local]:more}),/one complete/);
  const active=P.streams(fs.readFileSync(path.join(CORPUS,'test files new/SW2022/C00_cube_10mm/model.SLDPRT')));
  assert.throws(()=>guarded({...all,[partition]:active[partition]}),/both present/);
});
test('strict archive checks history and the native fields it uses',needsCorpus,()=>{
  const all=P.streams(original('f750218b')),frames=P.sections(all[partition],0).out;
  const [h,d]=frames;
  const delta=Buffer.from(d.body);
  // First pointer in the sole WORLD replacement is assembly. Null codec word is 1.
  const head=S.parasolid.xt.parse(h.body,true),decl=head.edits[0];
  const at=delta.indexOf(Buffer.from(h.body).subarray(decl.start,decl.end))+decl.end-decl.start+2;
  assert.equal(delta.readUInt16BE(at),1);
  delta.writeUInt16BE(2,at);
  assert.throws(()=>guarded({...all,[partition]:Buffer.concat([pack(h.body),pack(delta)])}),/unsupported or nonempty history/);
  assert.throws(()=>guarded(editLocal(all,(b,q)=>{
    const n=q.nodes.find(n=>n.name==='EDGE'),s=field(q,n,'curve');
    assert.equal(s.end-s.start,2);b.writeUInt16BE(30000,s.start);
  })),/unresolved geometry/);
  assert.throws(()=>guarded(editLocal(all,(b,q)=>{
    const n=q.nodes.find(n=>n.name==='POINT'),s=field(q,n,'pvec');
    b.writeDoubleBE(b.readDoubleBE(s.start)+1e-8,s.start);
  })),/rectangular|LINE/);
  assert.throws(()=>guarded(editLocal(all,(b,q)=>{
    const n=q.nodes.find(n=>n.name==='FIN'),s=field(q,n,'other');
    assert.equal(s.end-s.start,2);b.writeUInt16BE(n.index+1,s.start);
  })),/reciprocal/);
  function attr(label,fn){
    return editLocal(all,(b,q)=>{
      const by=new Map(q.nodes.map(n=>[n.index,n]));
      const a=q.nodes.find(n=>n.name==='ATTRIBUTE'&&n.values.owner===1&&
        by.get(by.get(n.values.definition).values.identifier).values.string===label);
      const n=a.values.fields.map(i=>by.get(i)).find(n=>n?.name==='INT_VALUES');
      const s=field(q,n,'values');assert.equal(s.end-s.start,4);fn(b,s);
    });
  }
  assert.throws(()=>guarded(attr('BODY_IN_LIGHTWEIGHT_PERM',(b,s)=>b.writeInt32BE(0,s.start))),/membership/);
  assert.equal(guarded(attr('ATOM_ID_2001',(b,s)=>b.writeInt32BE(205,s.start))).sourceProof.atom,205);
});
test('other archives and ordinary nonempty parts retain their own routes',needsCorpus,()=>{
  assert.throws(()=>guarded(P.streams(original('bf11f45c'))),/strict native archive/);
  assert.throws(()=>guarded(P.streams(original('d889c6fc'))),/strict native archive/);
  const legacy=original('4df87793');
  assert.equal(S.readBrep(legacy).source,'LocalBodies');
  assert.throws(()=>P.assembleStrict(P.streams(legacy),'Config-0-Partition'),/competing local/);
  const cube=fs.readFileSync(path.join(CORPUS,'test files new/SW2022/C00_cube_10mm/model.SLDPRT'));
  assert.ok(S.parse(cube).faces.length);
  assert.equal(guarded(P.streams(cube)).kind,'partition');
});


test('strict ordinary source refuses a hidden member',()=>{
  const raw=fs.readFileSync(path.join(__dirname,'../samples/sw2022/C04_cube_hole_5mm.SLDPRT')),all=P.streams(raw);
  const [first,...rest]=P.sections(all[partition],0).out;
  const bytes=Buffer.from(first.body),q=S.parasolid.xt.parse(bytes,true);
  const by=new Map(q.nodes.map(n=>[n.index,n])),B=q.nodes.find(n=>n.name==='BODY');
  const a=q.nodes.find(n=>n.name==='ATTRIBUTE'&&n.values.owner===B.index&&
    by.get(by.get(n.values.definition)?.values.identifier)?.values.string==='BODY_IN_LIGHTWEIGHT_PERM');
  const n=a.values.fields.map(i=>by.get(i)).find(n=>n?.name==='INT_VALUES');
  const s=field(q,n,'values');assert.equal(s.end-s.start,4);assert.equal(bytes.readInt32BE(s.start),1);
  bytes.writeInt32BE(0,s.start);
  assert.throws(()=>guarded({...all,[partition]:Buffer.concat([pack(bytes),...rest.map(x=>pack(x.body))])}),/ordinary BODY is not an active member/);
});

test('strict archive certifies two tubes after both empty WORLD replacements',needsCorpus,()=>{
  for(const [id,volume] of [['346a04bc',9.597565556716826],['766ad273',15.22101640664256]]){
    const raw=original(id),opts={strictNative:true,timestamp:'2000-01-01T00:00:00'};
    const r=S.readBrep(raw,opts);
    assert.equal(r.configuration.by,'flag-and-header');
    assert.equal(r.kind,'archive local');
    assert.deepEqual([r.sourceProof.member,r.sourceProof.checkedEmptyHistoryStages,r.sourceProof.faces],[1,2,4]);
    assert.equal(r.parsed.unresolved.length,r.sourceProof.unresolvedNonGeometryPointers);
    assert.deepEqual([r.ownership.faces,r.ownership.loops,r.ownership.fins],[4,8,8]);
    const step=S.toSTEP(raw,opts);
    assert.equal(step.report.native.certificate.kind,'tube');
    assert.deepEqual([step.report.bodies,step.report.exactEdges,step.report.fittedCurves,step.report.fittedSurfaces],[1,4,0,0]);
    assert.ok(Math.abs(S.volume(raw,opts).volume*1e9-volume)<1e-12);
    assert.equal(step.text,S.toSTEP(raw,{timestamp:opts.timestamp}).text);
    assert.deepEqual(S.toSTL(raw,opts),S.toSTL(raw));
  }
});

test('strict tube archive refuses unresolved or competing source evidence',needsCorpus,()=>{
  const all=P.streams(original('346a04bc')),[h,d]=P.sections(all[partition],0).out;
  // EXP2500: these offsets belong to the pinned test history, not the source selector.
  const cases=[
    ['root',102,4],['fork link',119,7],['dangling stage',115,123],['insertion',144,12],
    ['non-WORLD replacement',154,12],['first BODY pointer',318,4],
    ['second BODY pointer',460,4],['wrong previous stage',413,5],['cycle',411,4],
  ];
  const check=b=>guarded({...all,[partition]:Buffer.concat([pack(h.body),pack(b)])});
  for(const [label,offset,value] of cases){
    const b=Buffer.from(d.body);b.writeUInt16BE(value,offset);
    assert.throws(()=>check(b),/unsupported or nonempty history/,label);
  }
  const primary=Buffer.from(h.body),parsed=S.parasolid.xt.parse(primary,true);
  const world=parsed.nodes.find(n=>n.name==='WORLD'),highest=field(parsed,world,'highest_id');
  assert.equal(world.values.current_id,world.values.highest_id);
  assert.equal(highest.end-highest.start,4);
  primary.writeInt32BE(world.values.highest_id+1,highest.start);
  assert.throws(()=>guarded({...all,[partition]:Buffer.concat([pack(primary),pack(d.body)])}),/history/);
  const shifted=Buffer.from(d.body);
  // Keep the stage roster linked, but move allocated stage 3 to address 6.
  for(const offset of [104,113,413]){assert.equal(shifted.readUInt16BE(offset),4);shifted.writeUInt16BE(7,offset);}
  assert.throws(()=>check(shifted),/history/);
  assert.throws(()=>check(d.body.subarray(0,-1)),/history|truncated/);
  assert.throws(()=>check(Buffer.concat([d.body,d.body.subarray(-4)])),/history/);
  const excluded=Buffer.from(all[local]),start=excluded.indexOf(Buffer.from(P.GUID))-4;
  assert.equal(excluded.readUInt32LE(start-10),0);excluded.writeUInt32LE(1,start-10);
  assert.throws(()=>guarded({...all,[local]:excluded}),/named LocalBodies entry is excluded/);
  const reserved=Buffer.from(all[local]);assert.equal(reserved[start-6],0);reserved[start-6]=1;
  assert.throws(()=>guarded({...all,[local]:reserved}),/tube LocalBodies wrapper byte/);
  assert.throws(()=>guarded({...all,'Contents/Config-0-GhostPartition':all[partition]}),/competing GhostPartition/);
  for(const name of ['Contents/Config-1-Partition','Config-1-FeatureBodies/LocalBodies','Contents/Config-1-Body'])
    assert.throws(()=>guarded({...all,[name]:all[partition]}),/competing tube native source scope/,name);
  assert.throws(()=>guarded(editLocal(all,(b,q)=>{
    const body=q.nodes.find(n=>n.name==='BODY'),s=field(q,body,'previous');
    assert.equal(s.end-s.start,2);assert.equal(b.readUInt16BE(s.start),1);
    b.writeUInt16BE(30000,s.start);
  })),/unexpected tube BODY previous/);
  assert.throws(()=>guarded({...all,LocalBodies:all[local]}),/competing local/);
  for(const key of ['key','index_map','node_id_index_map','schema_embedding_map','mesh_offset_data']){
    assert.throws(()=>guarded(editLocal(all,(b,q)=>{
      const body=q.nodes.find(n=>n.name==='BODY'),shell=q.nodes.find(n=>n.name==='SHELL'),s=field(q,body,key);
      assert.equal(s.end-s.start,2);assert.equal(b.readUInt16BE(s.start),1);
      b.writeUInt16BE(shell.index+1,s.start);
    })),/unexpected tube BODY/,key);
  }
  for(const key of ['frame','owner'])for(const i of [0,1]){
    assert.throws(()=>guarded(editLocal(all,(b,q)=>{
      const body=q.nodes.find(n=>n.name==='BODY'),region=q.nodes.filter(n=>n.name==='REGION')[i],s=field(q,region,key);
      assert.equal(s.end-s.start,2);assert.equal(b.readUInt16BE(s.start),1);
      b.writeUInt16BE(body.index+1,s.start);
    })),/unexpected tube REGION/,key);
  }
  for(const [kind,key,message] of [
    ['FIN','vertex',/unexpected tube FIN vertex link/],
    ['FIN','next_at_vx',/unexpected tube FIN vertex link/],
    ['EDGE','next_on_curve',/unexpected tube EDGE curve link/],
    ['EDGE','previous_on_curve',/unexpected tube EDGE curve link/],
  ]){
    assert.throws(()=>guarded(editLocal(all,(b,q)=>{
      const [n,other]=q.nodes.filter(n=>n.name===kind),s=field(q,n,key);
      assert.equal(s.end-s.start,2);assert.equal(b.readUInt16BE(s.start),1);
      b.writeUInt16BE(other.index+1,s.start);
    })),message,key);
  }
  assert.throws(()=>guarded(editLocal(all,(b,q)=>{
    const n=q.nodes.find(n=>n.name==='EDGE'),s=field(q,n,'curve');
    b.writeUInt16BE(30000,s.start);
  })),/unresolved geometry/);
  assert.throws(()=>guarded(editLocal(all,(b,q)=>{
    const n=q.nodes.find(n=>n.name==='CYLINDER'),s=field(q,n,'geometric_owner');
    b.writeUInt16BE(n.index+1,s.start);
  })),/tube surface ownership/);
});

test('isomorphic partition reader without the analytic verifier refuses strict tube selection',needsCorpus,()=>{
  const raw=original('346a04bc'),vm=require('node:vm');
  const globals={Uint8Array,DataView,SLDPRTModern:S.container.modern,SLDPRTOLE:S.container.ole,
    SLDPRTXT:S.parasolid.xt,SLDPRTInflate:{inflate:S.inflateZlib,inflateRaw:S.inflateRaw},
    SLDPRTBlast:S.container.blast,SLDPRTSelect:require('../src/parasolid/select')};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/parasolid/partition.js'),'utf8'),globals);
  assert.throws(()=>globals.SLDPRTPartition.readBody(raw,{strictNative:true}),/expected a certified tube/);
});

test('strict tube notices a GhostPartition directory name without reading its payload',needsCorpus,()=>{
  const modern=S.container.modern,readDirectory=modern.readDirectory;
  let read=0;
  modern.readDirectory=b=>[...readDirectory(b),{name:'Contents/Config-0-GhostPartition',
    get dataStart(){read++;throw Error('unexpected GhostPartition read');}}];
  try {
    assert.throws(()=>S.readBrep(original('346a04bc'),{strictNative:true}),/competing GhostPartition/);
    assert.equal(S.readBrep(original('f750218b'),{strictNative:true}).sourceProof.faces,6);
    assert.equal(read,0);
  } finally {modern.readDirectory=readDirectory;}
});
