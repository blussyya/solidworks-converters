'use strict';
// EXP-132. These are observations on the named fixtures, not general LIMIT validation rules.
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const S=require('../src'),N=require('../src/brep/native'),G=require('../src/geom/eval');
const {CORPUS}=require('./helpers/common');
const files=[
  ['2013/f666f342_head_face.sldprt',2040,86,46],
  ['2013/82981f2a_head_back.sldprt',1124,48,19],
  ['2013/exports-SW2026/82981f2a_head_back-2026.sldprt',1124,48,19],
  ['2022/3c4752f1_A-2226-01_Input_Inline_Tube_Adapter.SLDPRT',132,6,1]
];
const online=CORPUS&&path.join(CORPUS,'test files online');
const needs={skip:online&&require('node:fs').existsSync(online)?false:'requires the online corpus'};
for(const [file,L,T,H] of files)test('native LIMIT vectors and chart endpoints: '+file,needs,()=>{
  const parsed=S.readBrep(path.join(online,file)).parsed;
  assert(!parsed.error);
  const byId=new Map(parsed.nodes.map(n=>[n.index,n.values]));
  const counts={L:0,T:0,H:0};
  for(const node of parsed.nodes.filter(n=>n.type===38)){
    const c=node.values,points=byId.get(c.chart).hvec;
    for(const side of ['start','end']){
      if(!c[side])continue;
      const {type,hvec}=byId.get(c[side]);
      counts[type]++;
      const endpoint=side==='start'?points[0]:points.at(-1);
      if(type==='H'){
        assert.equal(c.start,c.end);
        assert(G.dist(points[0],points.at(-1))<1e-12);
        assert.equal(G.dist(hvec[0],points.at(-1)),0);
      }else{
        assert.equal(hvec.length,type==='T'?2:1);
        assert.equal(G.dist(hvec.at(-1),endpoint),0);
        if(type==='T')assert(G.dist(hvec[0],endpoint)>0);
      }
    }
  }
  assert.deepEqual(counts,{L,T,H:2*H});
});

// The derivative of a quadratic Bezier is linear. Evaluate the stationary
// point from the control polygon independently of the B-spline evaluator.
function checkTurn(c,j){
  const [a,b,z]=c.ctrl.slice(j,j+3).map(p=>p[0]);
  const s=(a-b)/(a-2*b+z);
  assert(s>0&&s<1);
  const lo=c.knots[j+2],hi=c.knots[j+3],t=lo+s*(hi-lo);
  const u=a*(1-s)**2+2*b*s*(1-s)+z*s*s;
  const result=G.bsplineCurve(c,t);
  assert(Math.abs(result.d[0])<1e-14);
  assert(Math.abs(result.p[0]-u)<1e-14);
  const ends=[c.ctrl[0][0],c.ctrl.at(-1)[0]];
  assert(u<Math.min(...ends)-1e-8||u>Math.max(...ends)+1e-8);
}

test('a quadratic u reversal survives reversed control order',()=>{
  const ctrl=[[0,0,0],[-1,0.5,0],[2,1,0]];
  for(const points of [ctrl,ctrl.slice().reverse()])
    checkTurn({ctrl:points,degree:2,knots:[0,0,0,1,1,1]},0);
});

test('diagonal blend trims reverse u and their spine limits have no extra vector',needs,()=>{
  const m=N.build(S.readBrep(path.join(online,files[0][0])).parsed);
  const edges=[...m.edges.values()].filter(e=>[1171,11067,11272].includes(e.displayId));
  assert.equal(edges.length,3);
  for(const edge of edges){
    const {surface,c2}=edge.curve.basis,sp=surface.spine.basis||surface.spine;
    assert.equal(c2.degree,2);
    assert(!c2.weights);
    for(const limit of [sp.start,sp.end]){
      assert.equal(limit.type,'L');
      assert.equal(limit.hvec.length,1);
    }
    let turns=0;
    for(let j=0;j+2<c2.ctrl.length;j+=2){
      const [a,b,z]=c2.ctrl.slice(j,j+3).map(p=>p[0]);
      if((b-a)*(z-b)<0){checkTurn(c2,j);turns++;}
    }
    assert.equal(turns,1);
  }
});
