'use strict';
const {parse}=require('./xt');
const {auditFinTrims}=require('./fin-trims');
const {countedKnots}=require('../brep/native');

const finiteRange=q=>Array.isArray(q)&&q.length===2&&q.every(Number.isFinite)&&q[0]<q[1];
const bits=new DataView(new ArrayBuffer(8)),mask=(1n<<52n)-1n;

// Represent each literal binary64 parameter in units of 2^-1074.
function dyadic(x){
  bits.setFloat64(0,x);
  const raw=bits.getBigUint64(0),e=(raw>>52n)&2047n,f=raw&mask;
  const n=e?((1n<<52n)|f)<<(e-1n):f;
  return raw>>63n?-n:n;
}
function tagged(byId,p,type){
  const n=byId.get(p);
  if(n?.type!==type)throw Error('missing typed native record '+p);
  return n;
}
function canonical(n,byId,axis=''){
  const k=countedKnots(n,i=>byId.get(i),axis),v=n.values;
  const range=[k[v[axis+'degree']],k[v['n_'+axis+'vertices']]];
  if(!finiteRange(range))throw Error('empty counted knot interval at '+n.index);
  return {k,range};
}
function classify(lo,hi,L,H){
  if(hi<L)return 'below';
  if(lo>H)return 'above';
  if(lo>=L&&hi<=H)return 'within';
  return 'partial';
}

// EXP-2467/2477/2481. On one affine span the clipped endpoints bound every UV coordinate.
function affineRange(control0,control1,knot,saved){
  const [a,b]=knot.map(dyadic),[x,y]=[control0,control1].map(dyadic);
  const A=(b-a)*x,B=y-x;
  const p=saved.map(t=>A+B*(dyadic(t)-a));
  const [lo,hi]=p[0]<=p[1]?p:p.slice().reverse();
  return {lo,hi,d:b-a};
}
function ownUV(byId,trace){
  const pc=tagged(byId,trace.parameterCurve,134),c=tagged(byId,pc.values.nurbs,136),v=c.values;
  const t=tagged(byId,trace.trim,133),saved=[t.values.parm_1,t.values.parm_2];
  if(!saved.every(Number.isFinite)||saved[0]===saved[1])throw Error('nonfinite or empty saved trim at '+t.index);
  if(v.rational!==false||v.vertex_dim!==2)throw Error('not a nonrational two-dimensional p-curve at '+c.index);
  const cv=tagged(byId,v.bspline_vertices,45),C=cv.values.vertices;
  if(!Array.isArray(C)||C.length!==2*v.n_vertices||C.length!==cv.length||!C.every(Number.isFinite))
    throw Error('invalid physical UV controls at '+c.index);
  const {k,range}=canonical(c,byId);
  return {k,range,saved,C,v};
}
function singleSpan(u){
  const {v,k,range}=u;
  return v.periodic===false&&v.degree===1&&v.n_vertices===2&&k[0]===range[0]&&k[3]===range[1];
}
function carrierRoles(byId,trace,u){
  const host=byId.get(trace.basisSurface);
  if(host?.type!==124)return {state:'unexamined',reason:'not a B_SURFACE chart'};
  if(!singleSpan(u))return {state:'unexamined',reason:'not one nonperiodic affine p-curve span'};
  const n=tagged(byId,host.values.nurbs,126),d=tagged(byId,host.values.data,125).values;
  if(['analytic','swept','spun','blend'].some(k=>d[k+'_form']!==0))
    return {state:'unexamined',reason:'carrier has a competing stored form'};
  const axes={};
  for(const [i,axis] of ['u','v'].entries()){
    if(n.values[axis+'_periodic']!==false){
      axes[axis]={state:'unexamined',reason:'periodic carrier axis'};
      continue;
    }
    const canonicalBounds=canonical(n,byId,axis+'_').range,original=d['original_'+axis+'int'],extended=d['extended_'+axis+'int'];
    if(!finiteRange(original)||!finiteRange(extended)){
      axes[axis]={state:'unexamined',reason:'missing saved carrier interval'};
      continue;
    }
    const {lo,hi,d:D}=affineRange(u.C[i],u.C[i+2],u.range,u.saved);
    const roles={canonical:canonicalBounds,original,extended};
    axes[axis]={state:'compared',roles:Object.fromEntries(Object.entries(roles).map(([k,b])=>{
      const [l,h]=b.map(x=>D*dyadic(x));
      return [k,{bounds:b,relation:classify(lo,hi,l,h)}];
    }))};
  }
  return {state:'compared-literal-intervals',axes};
}
function inspectFinDomain(byId,trace){
  try{
    const u=ownUV(byId,trace),[lo,hi]=u.saved.slice().sort((a,b)=>a-b);
    const relation=classify(lo,hi,...u.range);
    const own={saved:u.saved,canonical:u.range,relation,periodic:u.v.periodic};
    if(relation!=='within')return {own,carrier:{state:'unexamined',reason:'trim leaves its own counted knot interval'}};
    let carrier;
    try{carrier=carrierRoles(byId,trace,u);}catch(e){carrier={state:'unexamined',reason:e.message};}
    return {own,carrier};
  }catch(e){return {own:{state:'unexamined',reason:e.message},carrier:{state:'unexamined'}};}
}

// Domain checks use the stored chart only. They neither evaluate world geometry nor accept an export.
function auditFinDomains(expanded){
  const structural=auditFinTrims(expanded);
  if(!structural.some(e=>e.state==='linked'))return structural;
  const byId=new Map(parse(expanded,true).nodes.map(n=>[n.index,n]));
  return structural.map(e=>e.state!=='linked'?e:{...e,traces:e.traces.map(t=>({...t,domain:inspectFinDomain(byId,t)}))});
}
module.exports={auditFinDomains,inspectFinDomain};
