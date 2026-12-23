'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const test=require('node:test'),{deflateSync}=require('node:zlib');
const S=require('../src'),P=S.parasolid.partition,{walk}=require('./helpers/corpus');
const {CORPUS,needsCorpus}=require('./helpers/common');

const primary='Contents/Config-0-Partition',local='Config-0-FeatureBodies/LocalBodies';
const strict={strictNative:true};
function fixture(id){
  const file=walk(path.join(CORPUS,'test files online')).find(f=>path.basename(f).startsWith(id+'_'));
  assert.ok(file,id);
  return fs.readFileSync(file);
}

test('an ordinary solid can have a checked nonmember archive beside it',needsCorpus,()=>{
  for(const [id,faces,archived] of [['51065319',8,1],['55c163ac',452,1],['6fd68589',500,2],['05d0b4c3',500,2]]){
    const b=fixture(id),p=S.readBrep(b,strict);
    assert.equal(p.source,primary,id);
    assert.equal(p.ownership.faces,faces,id);
    assert.equal(p.sourceProof.excludedLocalFrames.length,archived,id);
    assert.ok(p.sourceProof.excludedLocalFrames.every(q=>q.member===0),id);
    assert.equal(S.brep.model(S.readBrep(b).parsed).faces.length,faces,id);
    assert.throws(()=>S.toSTEP(b,strict),/strict native analytic solid/,id);
  }
  assert.throws(()=>S.readBrep(fixture('db8a97e2'),strict),/strict native configuration/);
  assert.equal(S.toSTEP(fixture('f750218b'),strict).report.native.certificate.kind,'rectangular-solid');
});

function pack(body){
  const z=deflateSync(body),b=Buffer.alloc(36+z.length);
  b.writeUInt32LE(b.length-4,0);Buffer.from(P.GUID).copy(b,4);
  b.writeUInt32LE(body.length,20);b.writeUInt32LE(z.length,24);
  z.copy(b,28);return b;
}
test('ordinary selection refuses unproved archive exclusions',needsCorpus,()=>{
  const all=P.streams(fixture('51065319')),b=Buffer.from(all[local]);
  const start=36,flag=start-10,frame=P.sections(b,start).out[0];
  const run=x=>P.assembleStrict({...all,[local]:x},primary,undefined,{});
  const expect=(x,want)=>assert.throws(()=>run(x),want);
  const edit=(fn,header)=>{
    const raw=Buffer.from(frame.body),q=S.parasolid.xt.parse(raw,true);
    const edited=fn(raw,q)||raw;
    const p=Buffer.from(b.subarray(0,start)),z=pack(edited);
    p.writeUInt32LE(z.length+1,start-5);
    if(header!==undefined)p.writeUInt32LE(header,flag);
    return Buffer.concat([p,z]);
  };
  function membership(q){
    const by=new Map(q.nodes.map(n=>[n.index,n]));
    const a=q.nodes.find(n=>n.name==='ATTRIBUTE'&&by.get(n.values.owner)?.name==='BODY'&&
      by.get(by.get(n.values.definition)?.values.identifier)?.values.string==='BODY_IN_LIGHTWEIGHT_PERM');
    assert.ok(a);
    const value=a.values.fields.map(i=>by.get(i)).find(n=>n?.name==='INT_VALUES');
    const definition=by.get(a.values.definition),id=by.get(definition.values.identifier);
    return {a,value,id};
  }
  function span(q,node,key){return q.spans.find(s=>s.node===node.index&&s.label===node.name+'.'+key);}
  assert.equal(run(b).sourceProof.excludedLocalFrames.length,1);
  expect(edit((raw,q)=>{const {value}=membership(q);raw.writeInt32BE(1,span(q,value,'values').start);},0),/explicit nonmember/);
  expect(edit((raw,q)=>{const {value}=membership(q);raw.writeInt32BE(2,span(q,value,'values').start);}),/explicit nonmember/);
  expect(edit(()=>{},0),/explicit nonmember/);
  expect(edit((raw,q)=>{const {id}=membership(q);raw[span(q,id,'string').start]=95;}),/missing or repeated archive membership/);
  expect(edit((raw,q)=>{
    const {a}=membership(q);
    const i=q.spans.find(s=>s.start>=a.start&&s.end<=a.end&&s.label==='node_index');
    assert.equal(i.end-i.start,2);
    const dup=Buffer.from(raw.subarray(a.start,a.end));
    dup.writeUInt16BE(Math.max(...q.nodes.map(n=>n.index))+2,i.start-a.start);
    return Buffer.concat([raw.subarray(0,raw.length-4),dup,raw.subarray(raw.length-4)]);
  }),/missing or repeated archive membership/);
  expect(edit((raw,q)=>{
    const face=q.nodes.find(n=>n.name==='FACE'),point=q.nodes.find(n=>n.name==='POINT');
    const s=span(q,face,'front_shell');assert.equal(s.end-s.start,2);
    raw.writeUInt16BE(point.index+1,s.start);
  }),/archive FACE ownership/);
  const memberOne=edit((raw,q)=>{
    const {value}=membership(q);raw.writeInt32BE(1,span(q,value,'values').start);
  },0);
  const pair=Buffer.concat([b,memberOne.subarray(4)]);pair.writeUInt32LE(2,0);
  expect(pair,/explicit nonmember/);
  const count=Buffer.from(b);count.writeUInt32LE(2,0);
  expect(count,/LocalBodies entry name/);
  const end=Buffer.concat([b,Buffer.from([0])]);
  expect(end,/unconsumed LocalBodies/);
  expect(b.subarray(0,b.length-1),/unbounded or ambiguous LocalBodies frame/);
});
