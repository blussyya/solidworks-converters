'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const P=require('../src/parasolid/partition'),{countedKnots}=require('../src/brep/native');
const {CORPUS}=require('./helpers/common');

function fixture(knots,mult,extra={}){
  const n={index:1,values:{degree:2,n_vertices:4,n_knots:3,knots:2,knot_mult:3,...extra}};
  const K={index:2,type:128,length:knots.length,values:{knots}};
  const M={index:3,type:127,length:mult.length,values:{mult}};
  const byId=new Map([[2,K],[3,M]]);
  return {n,byId};
}

test('counted basis leaves the physical null/zero pairs in both arrays',()=>{
  const knots=Object.freeze([-1,0,2,null,null]),mult=Object.freeze([3,1,3,0,0]);
  const {n,byId}=fixture(knots,mult);
  const base=[-1,-1,-1,0,2,2,2];
  assert.deepEqual(countedKnots(n,i=>byId.get(i)),base);
  assert.equal(byId.get(2).values.knots,knots);
  assert.equal(byId.get(3).values.mult,mult);
  const plain=fixture(knots.slice(0,3),mult.slice(0,3),{periodic:true});
  assert.deepEqual(countedKnots(plain.n,i=>plain.byId.get(i)),base);
});

test('counted basis refuses a contradictory declaration or a non-null suffix',()=>{
  for(const [K,M,V,why] of [
    [[0,1,2,0],[3,1,3,0],{},/unverified spare/],
    [[0,1,2,null],[3,1,3,1],{},/unverified spare/],
    [[0,1,2,null],[3,1,3,0],{periodic:true},/unverified spare/],
    [[0,1,2,null],[3,1,3,0],{n_knots:4},/invalid knot/],
    [[0,0,2],[3,1,3],{},/invalid knot/],
    [[0,1,2],[3,4,3],{},/invalid knot/],
    [[0,1,2],[2,1,3],{},/expanded count/],
    [[0,1,2],[3,1],{},/physical arrays/],
    [[0,1,2],[3,1,3],{n_knots:1},/invalid declared/]
  ]){
    const {n,byId}=fixture(K,M,V);
    assert.throws(()=>countedKnots(n,i=>byId.get(i)),why);
  }
});

const parts=[
  ['2013','f666f342',10,0],
  ['2015','0739c559',9,4],
  ['2023','2f121983',5,12],
  ['2025','f0b9a118',0,6]
];
for(const [year,prefix,expectedCurve,expectedSurface] of parts){
  const dir=CORPUS&&path.join(CORPUS,'test files online',year);
  const name=dir&&fs.existsSync(dir)&&fs.readdirSync(dir).find(s=>s.startsWith(prefix));
  test('declared native knot prefixes: '+prefix,{skip:!name&&'requires the online corpus'},()=>{
    const parsed=P.readBody(fs.readFileSync(path.join(dir,name))).parsed;
    assert.ifError(parsed.error);
    const nodes=new Map(parsed.nodes.map(n=>[n.index,n]));
    let curves=0,surfaces=0;
    for(const n of parsed.nodes.filter(n=>n.type===126||n.type===136)){
      const v=n.values;
      for(const a of n.type===126?['u_','v_']:['']){
        const aK=nodes.get(v[a+'knots']),aM=nodes.get(v[a+'knot_mult']);
        const num=v['n_'+a+'knots'],knots=aK.values.knots,mult=aM.values.mult;
        if(knots.length===num)continue;
        const before=[knots.slice(),mult.slice()];
        const K=countedKnots(n,i=>nodes.get(i),a);
        assert.deepEqual(K,before[0].slice(0,num).flatMap((k,i)=>Array(before[1][i]).fill(k)));
        assert.equal(K.length,v['n_'+a+'vertices']+v[a+'degree']+1);
        assert.deepEqual([knots,mult],before);
        assert.deepEqual(knots.slice(num),Array(knots.length-num).fill(null));
        assert.deepEqual(mult.slice(num),Array(mult.length-num).fill(0));
        if(a)surfaces++;else curves++;
      }
    }
    assert.equal(curves,expectedCurve);
    assert.equal(surfaces,expectedSurface);
  });
}
