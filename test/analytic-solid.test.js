'use strict';

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const S=require('../src'),{verifyAnalyticSolid}=require('../src/brep/analytic-solid');
const {tessellate,check}=require('../src/brep/tessellate');
const {split}=require('../src/brep/split'),{resolve}=require('../src/brep/procedural');

function source(){
  const T={BODY:12,SHELL:13,FACE:14,LOOP:15,EDGE:16,FIN:17,VERTEX:18,REGION:19,POINT:29,LINE:30,CIRCLE:31,PLANE:50,CYLINDER:51};
  const nodes=[],add=(name,values)=>{const n={name,index:nodes.length+1,type:T[name],values};nodes.push(n);return n;};
  const n=[0,0,1],x=[1,0,0],vertices=[],edges=[],faces=[],vmap=new Map(),emap=new Map();
  const body=add('BODY',{body_type:1}),v=add('REGION',{body:body.index,type:'V'}),s=add('REGION',{body:body.index,type:'S'});
  const voidShell=add('SHELL',{body:0,region:v.index,face:0,next:0}),solid=add('SHELL',{body:body.index,region:s.index,front_face:0,next:0});
  Object.assign(v.values,{shell:voidShell.index,next:s.index,previous:0});
  Object.assign(s.values,{shell:solid.index,next:0,previous:v.index});
  function vertex(p){
    const k=p.join(',');
    if(!vmap.has(k)){
      const v=add('VERTEX',{owner:body.index,tolerance:null});
      const X=add('POINT',{owner:v.index,pvec:p.slice()});v.values.point=X.index;
      vmap.set(k,v);vertices.push(v);
    }
    return vmap.get(k);
  }
  function use(id,loop,vertices,geom){
    let e=emap.get(id),f;
    if(!e){
      const c=add(geom.type,geom.values);
      e=add('EDGE',{owner:body.index,tolerance:null,curve:c.index});
      c.values.owner=e.index;e.ends=[];
      emap.set(id,e);edges.push(e);
    }
    f=add('FIN',{loop:loop.index,vertex:vertices[1]?.index||0,edge:e.index,curve:0,sense:e.ends.length?'-':'+'});
    if(e.ends.length===1){
      const g=e.ends[0];g.values.other=f.index;f.values.other=g.index;
    }else e.values.fin=f.index;
    e.ends.push(f);return f;
  }
  function ring(c,r,dir){return {c,r,dir};}
  function surface(kind,p,dir,loops,normal=n,u=x,radius){
    const f=add('FACE',{sense:dir===1?'+':'-',tolerance:null,shell:solid.index,front_shell:voidShell.index});
    const a=add(kind,{owner:f.index,sense:'+',pvec:p.slice(),normal:normal.slice(),axis:normal.slice(),x_axis:u.slice(),radius});
    f.values.surface=a.index;faces.push(f);let last;
    for(const l of loops){
      const L=add('LOOP',{face:f.index,next:0});
      if(last)last.values.next=L.index;else f.values.loop=L.index;last=L;
      let F;
      if(Array.isArray(l)){
        F=l.map((p,k)=>{
          const q=l[(k+1)%l.length],A=vertex(p),B=vertex(q);
          return use('L'+[A.index,B.index].sort().join(','),L,[A,B],{type:'LINE',
            values:{sense:'+',pvec:p.slice(),direction:q.map((e,j)=>e-p[j])}});
        });
      }else{
        F=[use('C'+[...l.c,l.r].join(','),L,[],{type:'CIRCLE',
          values:{sense:l.dir===1?'+':'-',centre:l.c.slice(),normal:n.slice(),x_axis:x.slice(),radius:l.r}})];
      }
      L.values.fin=F[0].index;
      F.forEach((a,i)=>{
        a.values.forward=F[(i+1)%F.length].index;a.values.backward=F[(i+F.length-1)%F.length].index;
      });
    }
    return f;
  }
  function finish(){
    const chain=(arr,next,prev)=>arr.forEach((o,i)=>{
      o.values[next]=arr[i+1]?.index||0;o.values[prev]=arr[i-1]?.index||0;
    });
    chain(faces,'next','previous');chain(faces,'next_front','previous_front');
    chain(edges,'next','previous');chain(vertices,'next','previous');
    for(const v of vertices){
      const F=nodes.filter(n=>n.name==='FIN'&&n.values.vertex===v.index);
      chain(F,'next_at_vx','unused');v.values.fin=F[0].index;
    }
    Object.assign(body.values,{shell:solid.index,region:v.index,vertex:vertices[0]?.index||0,edge:edges[0].index});
    solid.values.face=faces[0].index;voidShell.values.front_face=faces[0].index;
    return {nodes};
  }
  return {ring,surface,finish};
}

function tube(){
  const {ring,surface,finish}=source(),lo=[3,1,-6],hi=[3,1,4],outer=5,inner=2;
  surface('PLANE',lo,-1,[ring(lo,outer,-1),ring(lo,inner,1)]);
  surface('PLANE',hi,1,[ring(hi,inner,-1),ring(hi,outer,1)]);
  surface('CYLINDER',lo,1,[ring(lo,outer,1),ring(hi,outer,-1)],undefined,undefined,outer);
  surface('CYLINDER',hi,-1,[ring(hi,inner,1),ring(lo,inner,-1)],undefined,undefined,inner);
  return finish();
}

function plate(second=8,shoulderNormal=-1){
  const {ring,surface,finish}=source(),L=[[0,0,1],[16,0,1],[16,8,1],[0,8,1]],
        H=L.map(([x,y])=>[x,y,9]),c0=[4,4,1],q=[4,4,3],c1=[4,4,9],d0=[second,4,1],d1=[second,4,9];
  surface('PLANE',L[0],-1,[L.slice().reverse(),ring(c0,2,1),ring(d0,1,1)]);
  surface('PLANE',H[0],1,[ring(d1,1,-1),H,ring(c1,1,-1)]);
  const normals=[[0,-1,0],[1,0,0],[0,1,0],[-1,0,0]];
  for(let i=0;i<4;i++){
    const j=(i+1)%4;
    surface('PLANE',L[i],1,[[L[i],L[j],H[j],H[i]]],normals[i],[0,0,1]);
  }
  surface('PLANE',q,shoulderNormal,[ring(q,2,-1),ring(q,1,1)]);
  surface('CYLINDER',c0,-1,[ring(c0,2,-1),ring(q,2,1)],undefined,undefined,2);
  surface('CYLINDER',q,-1,[ring(q,1,-1),ring(c1,1,1)],undefined,undefined,1);
  surface('CYLINDER',d0,-1,[ring(d0,1,-1),ring(d1,1,1)],undefined,undefined,1);
  return finish();
}

const numeric=o=>Number(o.integer)*2**o.powerOfTwo;
const cert=verifyAnalyticSolid;
test('literal translated annular tube retains its finite limits',()=>{
  const r=cert(tube());
  assert.deepEqual([r.kind,r.faces,r.loops,r.edges,r.vertices],['tube',4,8,4,0]);
  assert.equal(numeric(r.volume.sixA),0);
  assert.equal(numeric(r.volume.sixB),1260);
  assert.equal(r.volume.estimateM3,210*Math.PI);
});
test('literal disk caps bound one complete cylinder',()=>{
  const {ring,surface,finish}=source(),lo=[3,1,-6],hi=[3,1,4],r=5;
  surface('PLANE',hi,1,[ring(hi,r,1)]);
  surface('CYLINDER',hi,1,[ring(hi,r,-1),ring(lo,r,1)],undefined,undefined,r);
  surface('PLANE',lo,-1,[ring(lo,r,-1)]);
  const parsed=finish(),result=cert(parsed);
  assert.deepEqual([result.kind,result.faces,result.loops,result.edges,result.vertices],['cylinder',3,4,2,0]);
  assert.equal(numeric(result.volume.sixA),0);
  assert.equal(numeric(result.volume.sixB),1500);
  const wrongSense=structuredClone(parsed);
  wrongSense.nodes.find(n=>n.name==='FACE').values.sense='-';
  assert.throws(()=>cert(wrongSense),/disk cap winding/);
  parsed.nodes.find(n=>n.name==='PLANE').values.pvec[2]+=Number.EPSILON*4;
  assert.throws(()=>cert(parsed),/CIRCLE misses its support/);
});
test('literal caps retain disjoint stepped and unstepped bores',()=>{
  const r=cert(plate());
  assert.deepEqual([r.kind,r.faces,r.loops,r.edges,r.vertices],['bored-prism',10,18,18,8]);
  assert.equal(numeric(r.volume.sixA),6144);
  assert.equal(numeric(r.volume.sixB),-132);
  assert.equal(r.volume.estimateM3,1024-22*Math.PI);
});
test('unsupported or inconsistent geometry is refused before tessellation',()=>{
  for(const [edit,error] of [
    [p=>p.nodes.find(n=>n.name==='EDGE').values.tolerance=1e-9,/non-null/],
    [p=>p.nodes.find(n=>n.name==='CIRCLE').values.radius+=Number.EPSILON*8,/misses its support/],
    [p=>p.nodes.find(n=>n.name==='CIRCLE').values.centre[2]+=Number.EPSILON*4,/misses its support/],
    [p=>p.nodes.find(n=>n.name==='CIRCLE').values.x_axis=[1,0,Number.EPSILON],/CIRCLE frame/],
    [p=>p.nodes.find(n=>n.name==='CYLINDER').values.sense='-',/rim winding/],
    [p=>p.nodes.find(n=>n.name==='FIN').values.vertex=9999,/vertex/],
    [p=>p.nodes.find(n=>n.name==='FIN').values.curve=9999,/FIN curves/],
    [p=>p.hidden=[1],/filtered section/],
    [p=>p.error='incomplete',/incomplete/]
  ]){
    const p=tube();edit(p);assert.throws(()=>cert(p),error);
  }
  assert.throws(()=>cert(plate(6)),/bore disks/);
  assert.throws(()=>cert(plate(8,1)),/annulus/);
  const p=plate();p.nodes.find(n=>n.name==='POINT').values.pvec[0]+=Number.EPSILON*8;
  assert.throws(()=>cert(p),/LINE misses/);
});

// The regression parts are external to this repository; use the original files, not re-exports.
const d=process.env.SLDPRT_NATIVE_FIXTURES;
const cases=[
  ['5a8321d39ac4b6dc30743c71978033350991b5852298b072229c36caa9582581','bored-prism',[23,58,38,8],[56002.936802,56002.936803],
    'cf9e55318f0011efbc95bdefa49a994f856cae97b2be6f10f30e5440b27f1d25'],
  ['d472197d490e06b5c0e1762edc542b21be3e197cbd2b5fddc10df64dce6ece84','tube',[4,8,4,0],[7284.567965,7284.567966],
    '1fd0ee37d800be41911aa3e3c78da076ed2278e9121c2ce1cc44a506a789716a'],
];
const hash=x=>createHash('sha256').update(x).digest('hex');
function fraction(c){
  let n=BigInt(c.integer),d=6n;
  if(!n)return '0';
  if(c.powerOfTwo<0)d<<=BigInt(-c.powerOfTwo);else n<<=BigInt(c.powerOfTwo);
  let a=n<0n?-n:n,b=d;
  while(b){const r=a%b;a=b;b=r;}
  return d===a?String(n/a):`${n/a}/${d/a}`;
}
for(const [h,kind,counts,expected,digest] of cases)test(h.slice(0,8)+' exact volume from its ordinary native Partition',{skip:!d},()=>{
  const f=fs.readFileSync(path.join(d,h+'.sldprt'));assert.equal(hash(f),h);
  const r=S.readBrep(f),a=cert(r.parsed);
  assert.match(r.source,/\/Config-0-Partition$/);
  assert.equal(a.kind,kind);
  assert.deepEqual([a.faces,a.loops,a.edges,a.vertices],counts);
  const {sixA,sixB,estimateM3}=a.volume;
  assert.equal(hash(JSON.stringify([fraction(sixA),fraction(sixB)])),digest);
  const mm3=estimateM3*1e9;
  assert(mm3>=expected[0]&&mm3<=expected[1]);
  const exact=S.volume(f).volume;
  assert(Math.abs(exact-estimateM3)<estimateM3*1e-10);
  const o=split(resolve(S.brep.model(r.parsed)));
  const coarse=check(tessellate(o,{tolerance:1e-5})),fine=check(tessellate(o,{tolerance:2.5e-6}));
  for(const t of [coarse,fine]){
    assert.equal(t.openEdges,0);assert.equal(t.repeatedEdges,0);
    assert(t.volume>0);
  }
  assert(Math.abs(fine.volume-estimateM3)<=Math.abs(coarse.volume-estimateM3));
  const step=S.toSTEP(f,{mode:'exact'}).report;
  assert.equal(step.nativeFaces,a.faces);assert.equal(step.exactEdges,a.edges);
  assert.equal(step.fittedCurves+step.fittedSurfaces+step.tolerantEdges,0);
});

test('strict rectangular source refuses a one-ulp off-plane vertex',()=>{
  const file=path.join(__dirname,'../samples/sw2022/C00_cube_10mm.SLDPRT');
  const {parsed}=S.readBrep(file),r=verifyAnalyticSolid(parsed);
  assert.equal(r.kind,'rectangular-solid');
  assert.equal(r.faces,6);
  assert(Math.abs(r.volume.estimateM3*1e9-1000)<1e-10);
  const p=parsed.nodes.find(n=>n.name==='POINT');
  p.values.pvec[0]+=2**-60;
  assert.throws(()=>verifyAnalyticSolid(parsed),/LINE misses its finite trim or support/);
});

// The external inputs are pinned by content; the verifier does not use these fixture names.
const diskFixtures=process.env.SLDPRT_DISK_CAP_FIXTURES;
const disks=[
  ['0ae227649f341faa38931e77574733ff4b320d50a3f308043c518fd4f67617eb',0,0.015875,0.2032],
  ['629adcec128634e717fe6408dcd368cec0c272e7e70e4c09acf12b298f9a3e2c',4,0.0045,0.012],
];
for(const [digest,config,radius,height] of disks)test(
  digest.slice(0,8)+' writes analytic STEP with both literal disk caps',{skip:!diskFixtures},()=>{
    const f=fs.readFileSync(path.join(diskFixtures,digest+'.sldprt'));assert.equal(hash(f),digest);
    const ranges=S.container.modern.readDirectory(f).filter(e=>/displaylist/i.test(e.name));
    assert(ranges.length>0);
    const zlib=require('node:zlib'),inflate=zlib.inflateRawSync;
    zlib.inflateRawSync=(b,...args)=>{
      assert(!ranges.some(e=>b.buffer===f.buffer&&b.byteOffset<f.byteOffset+e.dataStart+e.compSize&&
        b.byteOffset+b.byteLength>f.byteOffset+e.dataStart),'DisplayList stream inflated');
      return inflate(b,...args);
    };
    const saved=S.display.parseSLDPRT;
    S.display.parseSLDPRT=()=>{throw Error('display parser called');};
    try{
      const {text,report}=S.toSTEP(f,{strictNative:true});
      const {certificate,configuration}=report.native;
      assert.equal(configuration.name,`Contents/Config-${config}-Partition`);
      assert.equal(certificate.kind,'cylinder');
      assert.deepEqual([certificate.faces,certificate.loops,certificate.edges,certificate.vertices],[3,4,2,0]);
      assert.equal(report.fittedCurves+report.fittedSurfaces+report.tolerantEdges+report.pcurveEdges,0);
      const expected=Math.PI*radius**2*height;
      assert(Math.abs(certificate.volume.estimateM3-expected)<=expected*8*Number.EPSILON);
      assert.match(text,/CYLINDRICAL_SURFACE/);
    }finally{S.display.parseSLDPRT=saved;zlib.inflateRawSync=inflate;}
  });
