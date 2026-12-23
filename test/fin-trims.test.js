'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const X=require('../src/parasolid/xt'),P=require('../src/parasolid/partition');
const {auditFinTrims}=require('../src/parasolid/fin-trims');
const {CORPUS}=require('./helpers/common');

function fixture({alias=false,change=()=>{}}={}){
  const axis=[0,0,1],x=[1,0,0],p=[0,0,0],peer=32772;
  const rows=[
    [12,1,{region:2,shell:3}],[19,2,{body:1,shell:3}],[13,3,{region:2,body:1,face:4,front_face:4}],
    [14,4,{shell:3,front_shell:3,surface:20,loop:6}],
    [14,5,{shell:3,front_shell:3,surface:21,loop:7}],
    [15,6,{face:4,fin:8}],[15,7,{face:5,fin:peer}],
    [16,10,{fin:8,owner:1}],
    [17,8,{loop:6,forward:8,backward:8,edge:10,other:peer,curve:11}],
    [17,peer,{loop:7,forward:peer,backward:peer,edge:10,other:8,curve:12,sense:'-'}],
    [133,11,{owner:8,basis_curve:13,parm_1:2,parm_2:0,sense:'-'}],
    [133,12,{owner:peer,basis_curve:14,parm_1:7,parm_2:9,point_1:[0,35,1]}],
    [137,13,{surface:alias?22:20,b_curve:15}],[137,14,{surface:21,b_curve:16,sense:'-'}],
    [134,15,{owner:13}],[134,16,{owner:14}],
    [51,20,{owner:4,axis,x_axis:x,pvec:p,radius:5}],
    [51,21,{owner:5,axis,x_axis:x,pvec:p,radius:7}],
    [51,22,{owner:1,axis,x_axis:x,pvec:p,radius:5}]
  ];
  change(Object.fromEntries(rows.map(([,i,v])=>[i,v])));
  const data=[];
  function number(width,v){
    const b=Buffer.alloc(width);
    if(width===1)b.writeUInt8(v);else if(width===2)b.writeInt16BE(v);else if(width===4)b.writeInt32BE(v);else b.writeDoubleBE(v);
    data.push(b);
  }
  function ptr(i){
    if(i<32767)number(2,i+1);
    else{number(2,-(i%32767+1));number(2,Math.floor(i/32767));}
  }
  const schema='SCH_1300242_13006';
  data.push(Buffer.from('PS\0\0'));number(2,0);number(4,schema.length);data.push(Buffer.from(schema));number(4,0);
  for(const [type,id,node] of rows){
    number(2,type);ptr(id);
    for(const {name,kind,count} of X.bases[type]){
      assert.equal(count,1);
      const value=node[name];
      if(kind==='p')ptr(value||0);
      else if(kind==='v')for(const n of value||[0,0,0])number(8,n);
      else if(kind==='c')number(1,(value||'+').charCodeAt(0));
      else number({u:1,d:4,f:8}[kind],value??0);
    }
  }
  number(2,1);ptr(0);
  return Buffer.concat(data);
}

test('links two physically distinct FIN trims without changing the XT bytes',()=>{
  const raw=fixture(),before=Buffer.from(raw),p=X.parse(raw,true);
  assert.ifError(p.error);
  const edge=p.spans.find(s=>s.node===10&&s.label==='EDGE.curve');
  const head=p.spans.find(s=>s.node===8&&s.label==='FIN.other');
  assert.equal(raw.readInt16BE(edge.start),1);
  assert.equal(head.end-head.start,4);
  const [linked]=auditFinTrims(raw);
  assert.equal(linked.state,'linked',linked.reason);
  assert.equal(linked.edge,10);
  assert.equal(linked.body,1);
  assert.deepEqual(linked.traces.map(x=>[x.fin,x.face,x.trim,x.basis,x.parameterCurve,x.finSense,x.trimSense,x.basisSense,x.surfaceRelation]),
    [[8,4,11,13,15,'+','-','+','same-address'],[32772,5,12,14,16,'-','+','-','same-address']]);
  assert.deepEqual(raw,before);
});

test('preserves separate chart addresses when the actual saved cylinder words agree',()=>{
  const [q]=auditFinTrims(fixture({alias:true}));
  assert.equal(q.state,'linked',q.reason);
  assert.equal(q.traces[0].surfaceRelation,'identical-cylinder-chart');
  assert.deepEqual([q.traces[0].faceSurface,q.traces[0].basisSurface],[20,22]);
});

test('declines an invalid trace or unsupported distinct chart without accepting its peer',()=>{
  for(const [change,reason] of [
    [n=>{n[32772].other=32772;},/reciprocal oriented FINs/],
    [n=>{n[32772].curve=0;},/wrong type for FIN.curve/],
    [n=>{n[11].owner=32772;},/does not belong to FIN/],
    [n=>{n[13].b_curve=999;},/wrong type for SP_CURVE.b_curve/],
    [n=>{n[4].loop=0;},/absent from its FACE/],
    [n=>{n[3].body=999;},/SHELL body and REGION body disagree/],
    [n=>{n[22].owner=5;},/unverified distinct SP_CURVE chart/],
    [n=>{n[13].original=15;},/unverified distinct SP_CURVE chart/],
    [n=>{n[22].sense='-';},/chart words disagree/],
    [n=>{n[22].x_axis=[1,-0,0];},/chart words disagree/],
    [n=>{n[22].radius=5+4*Number.EPSILON;},/chart words disagree/]
  ]){
    const [q]=auditFinTrims(fixture({alias:true,change}));
    assert.equal(q.state,'unsupported');
    assert.match(q.reason,reason);
    assert.equal(q.traces,undefined);
  }
  const brokenPrimary=fixture({change:n=>{n[10].curve=999;}});
  assert.deepEqual(auditFinTrims(brokenPrimary),[]);
  assert.throws(()=>auditFinTrims(fixture().subarray(0,-1)),/complete big-endian XT/);
});

const dir=CORPUS&&path.join(CORPUS,'test files online','2015');
const name=dir&&fs.existsSync(dir)&&fs.readdirSync(dir).find(x=>x.startsWith('0739c559_'));
test('the two independently checked cylinder aliases retain both native addresses',{skip:!name&&'requires the online corpus'},()=>{
  const z=require('node:zlib'),codec={inflate:z.inflateSync,inflateRaw:z.inflateRawSync};
  const streams=P.streams(fs.readFileSync(path.join(dir,name)),codec);
  const keys=Object.keys(streams).filter(n=>/^(?:Contents\/)?Config-0-Partition$/.test(n));
  assert.equal(keys.length,1);
  const parts=P.sections(streams[keys[0]],0,codec);
  assert.ifError(parts.error);
  assert.equal(parts.out[0].kind,'partition');
  const edges=auditFinTrims(parts.out[0].body);
  assert(edges.every(q=>q.state==='linked'));
  const aliases=edges.flatMap(q=>q.traces.filter(t=>t.surfaceRelation==='identical-cylinder-chart')
    .map(t=>[q.edge,t.fin,t.faceSurface,t.basisSurface])).sort((a,b)=>a[0]-b[0]);
  assert.deepEqual(aliases,[[6728,9647,8309,9653],[9843,9834,8317,9825]]);
});
