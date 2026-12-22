'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {auditQuarterTori}=require('../src/brep/exact-torus');
const P=require('../src/parasolid/partition'),X=require('../src/parasolid/xt');
const {CORPUS}=require('./helpers/common');

function fixture(){
  const nodes=[],add=(index,name,values)=>nodes.push({index,name,values});
  add(1,'BODY',{region:2});
  add(2,'REGION',{body:1,shell:3});
  add(3,'SHELL',{region:2,face:5,next:4});
  add(4,'SHELL',{region:2,front_face:5,next:0});
  for(const [index,surface,loop] of [[5,8,11],[6,9,13],[7,10,14]]){
    const next=index<7?index+1:0,previous=index>5?index-1:0;
    add(index,'FACE',{surface,loop,shell:3,front_shell:4,sense:'+',next,previous,next_front:next,previous_front:previous});
  }
  const A=[0,0,1],U=[1,0,0],O=[0,0,0];
  add(8,'TORUS',{centre:O,axis:A,x_axis:U,major_radius:5,minor_radius:2,sense:'+'});
  add(9,'PLANE',{pvec:[0,0,2],normal:A,x_axis:U,sense:'+'});
  add(10,'CYLINDER',{pvec:O,axis:A,x_axis:U,radius:7,sense:'+'});
  for(const [index,face,fin,next] of [[11,5,15,12],[12,5,16,0],[13,6,17,0],[14,7,18,0]])
    add(index,'LOOP',{face,fin,next});
  for(const [index,loop,edge,other,sense] of [[15,11,19,18,'+'],[16,12,20,17,'-'],[17,13,20,16,'+'],[18,14,19,15,'-']])
    add(index,'FIN',{loop,edge,other,sense,forward:index,backward:index,vertex:0,curve:0});
  add(19,'EDGE',{owner:1,curve:21,fin:15});
  add(20,'EDGE',{owner:1,curve:22,fin:17});
  add(21,'CIRCLE',{centre:O,normal:A,x_axis:U,radius:7,sense:'+'});
  add(22,'CIRCLE',{centre:[0,0,2],normal:A,x_axis:U,radius:5,sense:'+'});
  return {nodes,terminated:true,total:1,consumed:1};
}
const take=(p,id)=>p.nodes.find(n=>n.index===id).values;

test('quarter-torus selects the oriented short branch using reciprocal FINs',()=>{
  const p=fixture(),before=JSON.stringify(p),[q]=auditQuarterTori(p);
  assert.equal(q.state,'exact');
  assert.equal(q.direction,1);
  assert.deepEqual(q.rings.map(r=>[r.meridian,r.winding,r.peerType]),[[0,1,'CYLINDER'],[1,-1,'PLANE']]);
  assert.equal(JSON.stringify(p),before);
  take(p,5).sense='-';
  assert.match(auditQuarterTori(p)[0].reason,/windings do not select/);
  take(p,5).sense='+';
  take(p,15).backward=16;
  assert.equal(auditQuarterTori(p)[0].state,'unsupported');
});

test('an exact torus circle does not excuse a one-ulp gap to its actual peer',()=>{
  const p=fixture();
  take(p,9).pvec=[0,0,2+2*Number.EPSILON];
  assert.match(auditQuarterTori(p)[0].reason,/actual peer plane/);
  assert.equal(auditQuarterTori(p)[0].state,'contradictory-literal-incidence');
  take(p,21).radius=7+4*Number.EPSILON;
  assert.match(auditQuarterTori(p)[0].reason,/off its torus/);
  take(p,8).x_axis=[0.6,0.8,0];
  assert.equal(auditQuarterTori(p)[0].state,'unsupported');
});

function readOrdinary(file){
  const z=require('node:zlib'),codec={inflate:z.inflateSync,inflateRaw:z.inflateRawSync};
  const all=P.streams(fs.readFileSync(file),codec),names=Object.keys(all).filter(n=>/^(?:Contents\/)?Config-0-Partition$/.test(n));
  assert.equal(names.length,1);
  const {out,error}=P.sections(all[names[0]],0,codec);
  assert.ifError(error);
  assert.equal(out[0].kind,'partition');
  return X.parse(out[0].body,true);
}

const net=process.env.SLDPRT_NET_CORPUS,original=CORPUS&&path.join(CORPUS,'test files online','2025');
for(const [dir,prefix,exact,conflicts] of [
  [original,'50af9019',28,0],
  [net,'7093fd19',2,0],
  [net,'f79afd83',0,2]
]){
  const name=dir&&fs.existsSync(dir)&&fs.readdirSync(dir).find(n=>n.startsWith(prefix));
  test('quarter-torus ordinary source: '+prefix,{skip:!name&&'requires the pinned research fixture'},()=>{
    const p=readOrdinary(path.join(dir,name)),q=auditQuarterTori(p);
    assert.equal(q.filter(f=>f.state==='exact').length,exact);
    assert.equal(q.filter(f=>f.state==='contradictory-literal-incidence').length,conflicts);
  });
}
