'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path');
const S=require('../src'),{chooseNative}=require('../src/parasolid/select'),{verifyNativeOwnership}=require('../src/parasolid/topology');
const file=path.join(__dirname,'../samples/sw2022/C04_cube_hole_5mm.SLDPRT');
const data=()=>S.readBrep(file).parsed;
const testNames=['Contents/Config-0-Partition','Contents/Config-3-Partition'];
const L=s=>Buffer.from(s,'latin1');
const u32=v=>{const b=Buffer.alloc(4);b.writeUInt32LE(v);return b;};
const str=s=>Buffer.concat([Buffer.from([0xff,0xfe,0xff,s.length]),Buffer.from(s,'utf16le')]);
const row=(id,flag,extra)=>Buffer.concat([u32(flag),str('x'),u32(id),u32(100+id),str('x'),Buffer.alloc(8),str(''),str(''),Buffer.alloc(extra)]);
const model=(layout,flags)=>{
  const [extra,footer]=layout;
  return Buffer.concat([L('\xff\xff\x01\x00\x13\x00dmConfigMgrHeader_c'),Buffer.from([2,0]),
    L('\xff\xff\x01\x00\x10\x00dmConfigHeader_c'),row(0,flags[0],extra),Buffer.from([3,0x80]),row(3,flags[1],extra),Buffer.alloc(footer)]);
};
test('typed configuration chooses the flagged Partition without a mesh',()=>{
  for(const layout of [[0,0],[4,4],[4,12],[8,12],[16,8],[16,12]]){
    const streams={CMgrHdr2:model(layout,[0,1])};
    assert.deepEqual(chooseNative(streams,testNames),{name:testNames[1],by:'flag'});
    streams.Header2=Buffer.from('contents of active header');
    streams['Contents/Config-3-ModelHeader']=Buffer.from(streams.Header2);
    streams['Contents/Config-0-ModelHeader']=Buffer.from('contents of saved  header');
    assert.deepEqual(chooseNative(streams,testNames),{name:testNames[1],by:'flag-and-header'});
  }
});

test('similar, duplicate, or conflicting records cannot choose a native state',()=>{
  const CMgrHdr2=model([16,8],[0,1]),Header2=Buffer.from('same beginning different end');
  const mismatch={'Config-3-ModelHeader':Buffer.from('same beginning other end'),Header2,CMgrHdr2};
  assert.throws(()=>chooseNative(mismatch,testNames),/Header2 does not uniquely confirm/);
  assert.throws(()=>chooseNative({CMgrHdr2},[testNames[0]]),/active Config-3 has no/);
  assert.throws(()=>chooseNative({CMgrHdr2},[...testNames,'Config-03-Partition']),/ambiguous numbered partitions/);
  assert.throws(()=>chooseNative({CMgrHdr2:model([16,8],[1,1])},testNames),/expected one active/);
  assert.throws(()=>chooseNative({CMgrHdr2:CMgrHdr2.subarray(0,-1)},testNames),/unrecognised/);
  assert.throws(()=>chooseNative({CMgrHdr2,'Contents/CMgrHdr2':CMgrHdr2},testNames),/duplicate CMgrHdr2/);
  assert.throws(()=>chooseNative({CMgrHdr2,ModelStamps:Buffer.concat([u32(0),u32(100),u32(0)])},testNames),/conflicts/);
  assert.throws(()=>chooseNative({...mismatch,'Config-0-ModelHeader':Header2},testNames),/Header2 does not uniquely confirm/);
  assert.throws(()=>chooseNative({Header2},testNames),/missing CMgrHdr2/);
});

test('a verified shared carrier retains the actual FIN face, not its head',()=>{
  // Only topology is being tested. Two fixture faces are made to share a
  // carrier without asserting that their original trim geometry coincides.
  const p=data(),N=new Map(p.nodes.map(n=>[n.index,n]));
  const [head,f]=p.nodes.filter(n=>n.type===14);
  const carrier=head.values.surface,old=f.values.surface,loop=N.get(f.values.loop),fin=N.get(loop.values.fin);
  let at=Math.max(...N.keys());
  f.values.surface=carrier;
  for(const [a,b] of [[head,f],[f,head]]){
    a.values.next_on_surface=b.index;
    a.values.previous_on_surface=b.index;
  }
  const pc={type:137,name:'SP_CURVE',index:++at,values:{surface:carrier}};
  const trim={type:133,name:'TRIMMED_CURVE',index:++at,values:{basis_curve:pc.index}};
  fin.values.curve=trim.index;
  p.nodes.push(pc,trim);
  const report=verifyNativeOwnership(p);
  assert.equal(report.sharedCarriers,1);
  assert.deepEqual(report.fins.get(fin.index),{face:f.index,loop:loop.index,surface:carrier});
  // An identical carrier at a new address cannot substitute for the actual
  // support. Neither can a legitimate, differently owned native surface.
  for(const other of [old,++at]){
    const equal={...N.get(carrier),index:at};
    p.nodes.push(equal);pc.values.surface=other;
    assert.throws(()=>verifyNativeOwnership(p),/does not use its actual FACE surface/);
    p.nodes.pop();
  }
  pc.values.surface=carrier;head.values.previous_on_surface=0;
  assert.throws(()=>verifyNativeOwnership(p),/nonreciprocal FACE sharing links/);
});

test('a short carrier ring, wrong owner, or disconnected shell route fails',()=>{
  const p=data(),N=new Map(p.nodes.map(n=>[n.index,n])),[head,f,g]=p.nodes.filter(n=>n.type===14),s=N.get(head.values.surface);
  f.values.surface=g.values.surface=s.index;
  head.values.next_on_surface=head.values.previous_on_surface=f.index;
  f.values.next_on_surface=f.values.previous_on_surface=head.index;
  assert.throws(()=>verifyNativeOwnership(p),/does not cover its complete roster/);
  s.values.owner=g.index;
  assert.throws(()=>verifyNativeOwnership(p),/nonreciprocal FACE sharing links/);

  const other=data(),head2=other.nodes.find(n=>n.type===14),map=new Map(other.nodes.map(n=>[n.index,n]));
  const s2=map.get(head2.values.surface);
  s2.values.owner=head2.values.next;
  assert.throws(()=>verifyNativeOwnership(other),/owner is not a FACE using it/);
  s2.values.owner=head2.index;
  map.get(head2.values.front_shell).values.front_face=0;
  assert.throws(()=>verifyNativeOwnership(other),/both complete FACE shell routes/);
});

test('fixture with shared rings preserves every checked SP_CURVE face',t=>{
  const corpus=process.env.SLDPRT_CORPUS;
  const dir=corpus&&path.join(corpus,'test files online','2013');
  if(!dir||!fs.existsSync(dir))return t.skip('online part corpus unavailable');
  const n=fs.readdirSync(dir).find(f=>f.startsWith('f666f342_'));
  if(!n)return t.skip('f666f342 is absent');
  const {parsed}=S.readBrep(path.join(dir,n));
  const r=verifyNativeOwnership(parsed),N=new Map(parsed.nodes.map(n=>[n.index,n]));
  assert.equal(r.faces,732);
  assert.equal(r.sharedCarriers,35);
  let nonHead=0;
  for(const [i,m] of r.fins){
    const f=N.get(i);let c=N.get(f.values.curve);
    while(c?.type===133)c=N.get(c.values.basis_curve);
    if(c?.type!==137)continue;
    assert.equal(m.surface,c.values.surface);
    if(N.get(m.surface).values.owner!==m.face)nonHead++;
  }
  assert(nonHead>=10);
});
