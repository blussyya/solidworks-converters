'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {chartParameters}=require('../src').brep;

const plane={type:'plane',p:[0,0,0],n:[0,0,1],x:[1,0,0]};
const cylinder={type:'cylinder',p:[0,0,0],a:[0,0,1],x:[1,0,0],r:1};
const point=a=>[Math.cos(a),Math.sin(a),0];
const c={type:'intersection',baseParameter:-2,baseScale:0.5,
  chart:[-Math.PI/3,0,Math.PI/2,2*Math.PI/3].map(point),surfaces:[plane,cylinder]};

test('unequal circular chords cross the angular seam in either surface order',()=>{
  // The tangent projection of a unit circle chord direction is cos(half the angle).
  const expected=[-2,-1.5,-1.5+Math.sqrt(3)/2,-1.5+Math.sqrt(3)/2+Math.sqrt(3)/2*Math.tan(Math.PI/12)];
  for(const surfaces of [c.surfaces,[cylinder,plane]]){
    const p=chartParameters({...c,surfaces});
    assert.equal(p.length,expected.length);
    p.forEach((x,i)=>assert.ok(Math.abs(x-expected[i])<1e-12));
  }
});

test('the first interval needs only the header and two positions',()=>{
  assert.deepEqual(chartParameters({...c,chart:[[0,0,0],[0,3,4]],surfaces:[]}),[-2,0.5]);
});

test('ambiguous, invalid and off-surface charts yield no parameters',()=>{
  for(const invalid of [{baseParameter:null},{baseScale:0},{baseScale:Infinity},
    {chart:[[0,0,0],[0,0,0]]},{chart:[point(0),point(1),point(0)]},
    {chart:[point(0),[1,0,0.001],point(2)]},{surfaces:[plane,plane]},
    {surfaces:[plane,{type:'blend'}]}])assert.equal(chartParameters({...c,...invalid}),null);
});

const {CORPUS}=require('./helpers/common');
const part=CORPUS&&require('node:path').join(CORPUS,'test files online','2020','14f9214b_11.SLDPRT');
test('compact cylinder intersection agrees with stored delta parameters',
  {skip:part&&require('node:fs').existsSync(part)?false:'requires 14f9214b'},()=>{
  const S=require('../src'),m=S.brep.model(S.readBrep(part).parsed);
  const edge=m.edges.get(1624),curve=edge.curve.basis||edge.curve;
  assert.equal(curve.node,1626);
  // EXP-147. Field 11 in the separate delta chart with the same ordered XYZ.
  const expected=[0,0.008582957142121444,0.01185020871892124,0.015152271655467321,
    0.017263335785824604,0.019405419444790416,0.02121723297700689,0.02291971436151705,
    0.02555254579363533,0.02970498173659268,0.037065257135612595,0.03940986935777155];
  const values=chartParameters(curve);
  assert.equal(values.length,expected.length);
  values.forEach((v,i)=>assert.ok(Math.abs(v-expected[i])<1e-12));
});
