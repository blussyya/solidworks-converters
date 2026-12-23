'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {auditFinDomains,inspectFinDomain}=require('../src/parasolid/fin-domains');
const {CORPUS}=require('./helpers/common');

function fixture(){
  const map=new Map(),add=(index,type,values,length)=>map.set(index,{index,type,values,length});
  const trace={fin:1,trim:2,parameterCurve:3,basisSurface:7};
  add(2,133,{parm_1:0.5,parm_2:0});
  add(3,134,{nurbs:4});
  add(4,136,{rational:false,vertex_dim:2,n_vertices:2,degree:1,periodic:false,n_knots:2,knots:5,knot_mult:6,bspline_vertices:12});
  add(5,128,{knots:[0,1]},2);
  add(6,127,{mult:[2,2]},2);
  add(7,124,{nurbs:8,data:9});
  add(8,126,{n_u_vertices:2,n_v_vertices:2,u_degree:1,v_degree:1,n_u_knots:2,n_v_knots:2,
             u_knots:11,v_knots:5,u_knot_mult:6,v_knot_mult:6,u_periodic:false,v_periodic:false});
  add(9,125,{original_uint:[0.5,1],extended_uint:[0,1],original_vint:[0,1],extended_vint:[0,1],
             analytic_form:0,swept_form:0,spun_form:0,blend_form:0});
  add(11,128,{knots:[0.5,1]},2);
  add(12,45,{vertices:[0.5-2**-54,0.25,0.5,0.25]},4);
  return {map,trace};
}
const r=(o,axis,role)=>o.carrier.axes[axis].roles[role].relation;

test('exact clipped UV extrema keep original, extended and counted intervals separate',()=>{
  const {map,trace}=fixture(),before=JSON.stringify([...map]);
  const q=inspectFinDomain(map,trace);
  assert.equal(q.own.relation,'within');
  assert.deepEqual(q.own.saved,[0.5,0]);
  // At t=0.5 the exact UV is below 0.5, but binary64 rounds that midpoint to 0.5.
  assert.equal((map.get(12).values.vertices[0]+0.5)/2,0.5);
  assert.equal(r(q,'u','canonical'),'below');
  assert.equal(r(q,'u','original'),'below');
  assert.equal(r(q,'u','extended'),'within');
  assert.equal(r(q,'v','canonical'),'within');
  assert.equal(JSON.stringify([...map]),before);
  map.get(2).values.parm_1=1;
  assert.equal(r(inspectFinDomain(map,trace),'u','canonical'),'partial');
  map.get(12).values.vertices[0]=0.5;
  assert.equal(r(inspectFinDomain(map,trace),'u','canonical'),'within');
});

test('no periodic unwrap, trim clamp or competing carrier interpretation',()=>{
  const {map,trace}=fixture();
  map.get(8).values.u_periodic=true;
  assert.equal(inspectFinDomain(map,trace).carrier.axes.u.state,'unexamined');
  map.get(4).values.periodic=true;
  assert.equal(inspectFinDomain(map,trace).carrier.state,'unexamined');
  map.get(2).values.parm_1=1+Number.EPSILON;
  const out=inspectFinDomain(map,trace);
  assert.equal(out.own.relation,'partial');
  assert.equal(out.carrier.state,'unexamined');
  map.get(4).values.periodic=false;
  map.get(2).values.parm_1=0.5;
  map.get(9).values.blend_form=99;
  assert.match(inspectFinDomain(map,trace).carrier.reason,/competing stored form/);
});

const dir=CORPUS&&path.join(CORPUS,'test files online','2013');
const name=dir&&fs.existsSync(dir)&&fs.readdirSync(dir).find(n=>n.startsWith('f666f342_'));
test('two source trims below every counted U knot remain inside the distinct extended interval',
  {skip:!name&&'requires the online corpus'},()=>{
    const P=require('../src/parasolid/partition'),z=require('node:zlib'),codec={inflate:z.inflateSync,inflateRaw:z.inflateRawSync};
    const a=P.streams(fs.readFileSync(path.join(dir,name)),codec);
    const keys=Object.keys(a).filter(n=>/^(?:Contents\/)?Config-0-Partition$/.test(n));
    assert.equal(keys.length,1);
    const {error,out}=P.sections(a[keys[0]],0,codec);
    assert.ifError(error);
    const report=auditFinDomains(out[0].body);
    assert(report.every(e=>e.state==='linked'));
    for(const edge of report)for(const t of edge.traces)
      assert.equal(t.domain.own.relation,'within',JSON.stringify(t));
    for(const [edge,fin] of [[21239,21237],[23968,23970]]){
      const {domain:q}=report.find(e=>e.edge===edge).traces.find(t=>t.fin===fin);
      assert.equal(r(q,'u','canonical'),'below');
      assert.equal(r(q,'u','original'),'below');
      assert.equal(r(q,'u','extended'),'within');
    }
  });
