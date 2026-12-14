'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const G=require('../src/geom/eval');
const {add,mul,sub,unit,cross,dot,dist}=G;

function sweep(deg,phase,r=.026){
  const h=deg*Math.PI/180;
  return {type:'swept',curve:{type:'circle',c:[.017,-.021,.009],n:[0,0,1],
    x:[Math.cos(phase),Math.sin(phase),0],r},d:[0,Math.sin(h),Math.cos(h)]};
}

test('exterior sweep projection finds the supporting point across the seam',()=>{
  // Moving outward along a supporting normal preserves the exact nearest point.
  for(const deg of [0,20,68,85,95,140,180])for(const phase of [0,.73,2.51])
    for(const u of [-1e-6,0,1e-6,.9,2.4,4.6]){
      const s=sweep(deg,phase),e=G.surfaceEval(s,u,.012);
      const n=mul(unit(cross(e.du,e.dv)),Math.sign(dot(s.d,s.curve.n)));
      for(const h of [1e-10,.04,.4]){
        const p=add(e.p,mul(n,h)),foot=G.surfaceFoot(s,p);
        assert.ok(foot.u>=0&&foot.u<=G.TAU);
        assert.ok(dist(foot.q,e.p)<1e-12,`tilt ${deg}, phase ${phase}, u ${u}, offset ${h}`);
        assert.ok(Math.abs(dot(sub(p,foot.q),s.d))<1e-12);
      }
    }
});

test('cold projection avoids a two-cycle and selects the nearer exterior minimum',()=>{
  // Principal coordinates in metres. Reference positions from the stationary quartic.
  for(const [deg,phase,x,y,qx,qy] of [
    [48.938374035060406,4.785128375986771,.04971013741753995,.025641592724955847,0.023584986295489333,0.0071881079150049],
    [84.72506050020456,4.336539895915984,-.01438380776,-.04418112923,-0.012305515483288414,-0.0021056426354809366]
  ]){
    const s=sweep(deg,phase),Y=cross(s.d,[1,0,0]);
    const lift=(u,v)=>add(s.curve.c,add([u,0,0],mul(Y,v)));
    assert.ok(dist(G.surfaceFoot(s,lift(x,y)).q,lift(qx,qy))<1e-11);
  }
});

test('interior sweep projections keep distinct seeded minima',()=>{
  const s=sweep(50,.2),p=s.curve.c;
  const q=[Math.PI/2,3*Math.PI/2].map(t=>G.surfaceFoot(s,p,{u:t-.2,v:0}).q);
  assert.ok(Math.abs(dist(...q)-2*s.curve.r*s.d[2])<1e-12);
});

test('oblique sweep projection scales with the radius in a rotated frame',()=>{
  const rotate=v=>G.rotate(v,unit([1,2,-3]),1.13);
  for(const r of [1e-6,.026,1,1e4]){
    const s=sweep(89.99,.46,r);
    s.curve.c=[0,0,0];s.curve.x=rotate(s.curve.x);s.curve.n=rotate(s.curve.n);s.d=rotate(s.d);
    for(const u of [.1,1.4,3.1,5.2]){
      const e=G.surfaceEval(s,u,.5*r),p=add(e.p,mul(unit(cross(e.du,e.dv)),r));
      assert.ok(dist(G.surfaceFoot(s,p).q,e.p)<1e-12*r);
    }
  }
});
