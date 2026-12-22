'use strict';
// EXP-2394. Check an ordinary XT face without fitting or normalizing its words.
// A finite face certificate does not certify adjoining face domains or the BODY.
const bits=new DataView(new ArrayBuffer(8));
const fraction=(1n<<52n)-1n,unit=1n<<1074n,unit2=unit*unit;
function word(x){
  if(!Number.isFinite(x))throw Error('nonfinite geometry word');
  // Every finite binary64 is an integer multiple of 2^-1074.
  bits.setFloat64(0,x);
  const n=bits.getBigUint64(0),e=(n>>52n)&2047n,f=n&fraction;
  const q=e?((1n<<52n)|f)<<(e-1n):f;
  return n>>63n?-q:q;
}
const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0n);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const zero=a=>a.every(x=>x===0n);
const sq=a=>dot(a,a);
const sign=a=>a>0n?1:a<0n?-1:0;
function vec(n,k){
  const v=n.values[k];
  if(!Array.isArray(v)||v.length!==3)throw Error('missing vector '+n.name+'.'+k);
  return v.map(word);
}
function sense(n){
  const s=n.values.sense;
  if(s==='+'||s==='-')return s==='+'?1:-1;
  throw Error('missing orientation on '+n.name+' '+n.index);
}
function frame(n,a,b='x_axis'){
  const A=vec(n,a),B=vec(n,b);
  return sq(A)===unit2&&sq(B)===unit2&&dot(A,B)===0n;
}
const nil=p=>p===0||p===null;

function auditQuarterTori(parsed){
  if(!parsed||parsed.error||!parsed.terminated||parsed.total!==parsed.consumed||parsed.sections>1)
    throw Error('quarter-torus check requires one complete XT frame');

  const byId=new Map(parsed.nodes.map(n=>[n.index,n]));
  const get=(n,k)=>byId.get(n?.values[k]);
  const fins=new Map();
  for(const n of parsed.nodes)if(n.name==='FIN'){
    const i=n.values.edge;
    fins.set(i,(fins.get(i)||0)+1);
  }
  function owner(face){
    if(face?.name!=='FACE')return null;
    const shells=['shell','front_shell'].map(k=>get(face,k));
    if(shells.some(s=>s?.name!=='SHELL'))return null;
    const regions=shells.map(s=>get(s,'region'));
    if(regions.some(r=>r?.name!=='REGION'))return null;
    const [a,b]=regions.map(r=>get(r,'body'));
    return a===b&&a?.name==='BODY'?a:null;
  }
  function shellHas(f,which,head,next,previous){
    const s=get(f,which),seen=new Set();
    let p=s?.values[head],prev=0;
    while(!nil(p)){
      const q=byId.get(p);
      if(q?.name!=='FACE'||seen.has(p)||get(q,which)!==s||
         (prev===0?!nil(q.values[previous]):q.values[previous]!==prev))return false;
      seen.add(p);prev=p;p=q.values[next];
    }
    return seen.has(f.index);
  }
  const shellPair=f=>shellHas(f,'shell','face','next','previous')&&
    shellHas(f,'front_shell','front_face','next_front','previous_front');

  function loops(f){
    const found=new Map();
    let i=f.values.loop;
    while(!nil(i)){
      const l=byId.get(i);
      if(l?.name!=='LOOP'||found.has(i)||get(l,'face')!==f)return null;
      found.set(i,l);i=l.values.next;
    }
    return found;
  }
  function loopHas(loop,target){
    const head=loop.values.fin,seen=new Set();
    let i=head;
    do{
      const f=byId.get(i),next=get(f,'forward');
      if(f?.name!=='FIN'||seen.has(i)||get(f,'loop')!==loop||
         next?.name!=='FIN'||get(next,'backward')!==f)return false;
      seen.add(i);i=next.index;
    }while(i!==head);
    return seen.has(target.index);
  }

  function check(f,s){
    const base={face:f.index,surface:s.index};
    const out=(state,reason,detail={})=>({...base,state,reason,...detail});
    const unsupported=(reason,detail)=>out('unsupported',reason,detail);
    const contradiction=(reason,detail)=>out('contradictory-literal-incidence',reason,detail);
    const body=owner(f),ownLoops=loops(f);
    if(!body||!shellPair(f))return unsupported('face not bound to both shell lists');
    if(ownLoops?.size!==2)return unsupported('expected two owned loops');
    const O=vec(s,'centre'),A=vec(s,'axis'),R=word(s.values.major_radius),r=word(s.values.minor_radius);
    if(!frame(s,'axis')||!(R>r&&r>0n))return unsupported('requires a literal orthonormal ring torus');
    const rings=[];
    for(const l of ownLoops.values()){
      const fin=get(l,'fin'),o=get(fin,'other'),e=get(fin,'edge'),c=get(e,'curve');
      if(fin?.name!=='FIN'||get(fin,'loop')!==l||get(fin,'forward')!==fin||get(fin,'backward')!==fin||
         o?.name!=='FIN'||get(o,'other')!==fin||get(o,'edge')!==e||e?.name!=='EDGE'||get(e,'owner')!==body||
         c?.name!=='CIRCLE'||fins.get(e.index)!==2||
         [fin,o].some(z=>!nil(z.values.vertex)||!nil(z.values.curve))||
         sense(fin)===sense(o)||get(e,'fin')!==(sense(fin)===1?fin:o))
        return unsupported('expected a reciprocal direct vertexless circle');
      const peerLoop=get(o,'loop'),peer=get(peerLoop,'face'),p=get(peer,'surface');
      const detail={edge:e.index,peer:peer?.index};
      if(peerLoop?.name!=='LOOP'||peer===f||owner(peer)!==body||
         !shellPair(peer)||!loopHas(peerLoop,o)||!loops(peer)?.has(peerLoop.index))
        return unsupported('reciprocal FIN not bound to its own face in this BODY',detail);
      const C=vec(c,'centre'),N=vec(c,'normal'),radius=word(c.values.radius);
      if(!frame(c,'normal')||!(radius>0n))return unsupported('requires a literal orthonormal circle',detail);
      if(!zero(cross(A,N))||!zero(cross(sub(C,O),A)))return unsupported('noncoaxial torus ring',detail);
      const H=dot(sub(C,O),A),Q=(radius-R)*unit;
      if(H*H+Q*Q!==r*r*unit2)return contradiction('literal circle is off its torus',detail);
      let meridian;
      if(p?.name==='PLANE'){
        const n=vec(p,'normal');
        if(zero(n)||!zero(cross(n,N)))return unsupported('peer plane does not have a parallel normal',detail);
        if(dot(n,sub(C,vec(p,'pvec')))!==0n)return contradiction('literal circle is off its actual peer plane',detail);
        if(Q!==0n||H===0n)return unsupported('plane ring is not a cardinal tangent ring',detail);
        meridian=H>0n?1:3;
      }else if(p?.name==='CYLINDER'){
        const n=vec(p,'axis');
        if(!frame(p,'axis')||!zero(cross(n,N))||!zero(cross(sub(C,vec(p,'pvec')),N)))
          return unsupported('requires a literal coaxial peer cylinder',detail);
        if(word(p.values.radius)!==radius)return contradiction('literal circle is off its actual peer cylinder',detail);
        if(H!==0n||Q===0n)return unsupported('cylinder ring is not a cardinal tangent ring',detail);
        meridian=Q>0n?0:2;
      }else return unsupported('peer is not a plane or cylinder',detail);
      const winding=sign(dot(N,A))*sense(c)*sense(fin);
      rings.push({...detail,fin:fin.index,peerFin:o.index,curve:c.index,loop:l.index,peerSupport:p.index,peerType:p.name,meridian,winding});
    }
    rings.sort((a,b)=>b.winding-a.winding);
    const [start,end]=rings,direction=sense(s)*sense(f);
    if(start.edge===end.edge||start.winding!==1||end.winding!==-1)
      return unsupported('distinct opposing ring windings not established');
    if(start.peerType===end.peerType)return unsupported('requires one tangent plane and one tangent cylinder');
    // In the right-handed TORUS chart, increasing v turns from Q-positive to H-positive.
    if((end.meridian-start.meridian+4)%4!==(direction>0?1:3))
      return unsupported('saved windings do not select the quarter meridian',{rings,direction});
    return out('exact','quarter-meridian branch',{rings,direction,body:body.index});
  }
  return parsed.nodes.filter(f=>f.name==='FACE'&&get(f,'surface')?.name==='TORUS').map(f=>{
    const s=get(f,'surface');
    try{return check(f,s);}catch(e){
      return {face:f.index,surface:s.index,state:'unsupported',reason:e.message};
    }
  });
}
module.exports={auditQuarterTori};
