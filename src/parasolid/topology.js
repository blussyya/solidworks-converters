/* Graph checks over a parsed Parasolid body (output of xt.parse).
 *
 * Checks face/loop ownership, loop fin rings, reciprocal forward/backward fins, two-fin edge
 * rings with opposite senses, vertex -> point references, and B-spline control/knot array sizes
 * and knot order. Returns {checks, errors, rings}; an empty `errors` means every check passed.
 *
 * Moved verbatim from the EXP-071 audit (function `topology`). Isomorphic: loads in Node and as
 * a plain browser script (global SLDPRTTopology).
 */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.SLDPRTTopology=factory();
})(typeof self!=='undefined'?self:this,function(){
'use strict';
function topology(r){
  const m=new Map(r.nodes.map(n=>[n.index,n])),errors=[],rings=[];let checks=0;
  const test=(ok,msg)=>{checks++;if(!ok)errors.push(msg);};
  const target=(n,key,types,required=false)=>{const p=n.values[key];if(!p){test(!required,`${n.index}.${key}: missing`);return null;}const v=m.get(p);test(!!v&&types.includes(v.type),`${n.index}.${key} -> ${p}: type`);return v;};
  for(const n of r.nodes){const v=n.values;
    if(n.type===14){target(n,'surface',[50,51,52,53,54,56,59,60,67,68,124],true);target(n,'shell',[13],true);target(n,'front_shell',[13],true);
      let i=v.loop,seen=new Set();while(i){if(seen.has(i)){errors.push(`face ${n.index}: loop chain cycle`);break;}seen.add(i);const l=m.get(i);test(l?.type===15&&l.values.face===n.index,`face ${n.index}: loop ownership ${i}`);if(!l)break;i=l.values.next;}}
    if(n.type===15){target(n,'face',[14],true);const first=v.fin;let i=first,seen=new Set();do{const f=m.get(i);test(f?.type===17&&f.values.loop===n.index,`loop ${n.index}: fin ${i}`);if(!f||seen.has(i))break;seen.add(i);i=f.values.forward;}while(i!==first&&seen.size<=r.nodes.length);test(i===first&&seen.size>0,`loop ${n.index}: open fin ring`);rings.push({loop:n.index,fins:[...seen]});}
    if(n.type===17){target(n,'edge',[16]);target(n,'vertex',[18]);if(v.loop){const f=target(n,'forward',[17],true),b=target(n,'backward',[17],true);test(f?.values.backward===n.index,`fin ${n.index}: forward/backward`);test(b?.values.forward===n.index,`fin ${n.index}: backward/forward`);}
      if(v.edge){const o=target(n,'other',[17],true);test(o?.values.edge===v.edge,`fin ${n.index}: other edge`);}}
    if(n.type===16){const f=target(n,'fin',[17],true);test(f?.values.edge===n.index,`edge ${n.index}: fin owner`);if(f){const other=m.get(f.values.other);test(other?.values.other===f.index,`edge ${n.index}: two-fin ring`);test(other?.values.sense!==f.values.sense,`edge ${n.index}: opposite senses`);}}
    if(n.type===18)target(n,'point',[29],true);
    if(n.type===136||n.type===126){const surf=n.type===126,cv=target(n,'bspline_vertices',[45],true),expected=(surf?v.n_u_vertices*v.n_v_vertices:v.n_vertices)*v.vertex_dim;test(cv?.length===expected,`NURBS ${n.index}: control size`);
      for(const axis of surf?['u_','v_']:['']){const mult=target(n,axis+'knot_mult',[127],true),knots=target(n,axis+'knots',[128],true);const nk=v[surf?'n_'+axis+'knots':'n_knots'];// arrays may be allocated past n_knots; the spare slots are 0 / null (EXP-084)
        const spare=(a,empty)=>!a||a.slice(nk).every(empty);
        test(mult?.length>=nk&&knots?.length===mult?.length&&spare(mult?.values.mult,x=>x===0)&&spare(knots?.values.knots,x=>x===null||x===0),`NURBS ${n.index}: knot sizes`);if(knots)test(knots.values.knots.slice(0,nk).every((x,i,a)=>i===0||x>a[i-1]),`NURBS ${n.index}: knot order`);}}
  }
  return {checks,errors,rings};
}

/* Counts by node name, e.g. {BODY:1, FACE:6, EDGE:12, ...}. */
function census(r){return r.nodes.reduce((a,n)=>(a[n.name]=(a[n.name]||0)+1,a),{});}


/* EXP-2309/2315: a surface points to its FACE-use chain head. Neither
 * that head nor another geometrically equal surface can own someone
 * else's FIN. Verify literal ancestry before evaluating any curve. */
function verifyNativeOwnership(r,checked=topology(r)){
  const fail=why=>{throw Error('strict native topology: '+why);};
  if(checked.errors.length)fail(checked.errors[0]);
  const m=new Map(r.nodes.map(n=>[n.index,n]));
  if(m.size!==r.nodes.length)fail('duplicate native node address');
  const all=t=>r.nodes.filter(n=>n.type===t);
  const typed=(id,t,role)=>{
    const n=m.get(id);
    if(n?.type!==t)fail(role+' -> '+id+': wrong or missing node type');
    return n;
  };
  const [body,...extras]=all(12);
  if(!body||extras.length||r.hidden?.length||body.values.body_type!==1)
    fail('expected one selected solid BODY');
  const chain=(id,t,next,previous,role,visit)=>{
    const seen=new Set();
    let before=0;
    while(id!==0){
      if(seen.has(id))fail(role+': repeated address '+id);
      const n=typed(id,t,role);
      if(previous&&n.values[previous]!==before)fail(role+': wrong '+previous+' on '+id);
      seen.add(id);
      visit(n);before=id;id=n.values[next];
    }
    return seen;
  };
  const shells=new Set(),back=new Set(),front=new Set();
  const regions=chain(body.values.region,19,'next','previous','BODY region chain',region=>{
    if(region.values.body!==body.index)fail('REGION '+region.index+' belongs to a different BODY');
    chain(region.values.shell,13,'next',null,'REGION shell chain',shell=>{
      const s=shell.index;
      if(shell.values.region!==region.index||shells.has(s)||
         (shell.values.body!==0&&shell.values.body!==body.index))fail('invalid SHELL '+s+' ownership');
      shells.add(s);
      function faceChain(first,next,prev,owner,roster){
        chain(first,14,next,prev,'SHELL '+s+' '+owner+' chain',f=>{
          if(f.values[owner]!==s||roster.has(f.index))fail('FACE '+f.index+' is not uniquely owned by '+owner);
          roster.add(f.index);
        });
      }
      faceChain(shell.values.face,'next','previous','shell',back);
      faceChain(shell.values.front_face,'next_front','previous_front','front_shell',front);
    });
  });
  if(regions.size!==all(19).length||shells.size!==all(13).length||!shells.has(body.values.shell))
    fail('BODY region and shell roster is incomplete');
  const faces=all(14),groups=new Map(),fins=new Map(),visitedLoops=new Set();
  if(!faces.length||back.size!==faces.length||front.size!==faces.length)
    fail('BODY needs both complete FACE shell routes');
  for(const face of faces){
    const {surface,shell,front_shell}=face.values;
    if(shell===front_shell)fail('FACE '+face.index+' has the same shell on both sides');
    if(!groups.has(surface))groups.set(surface,new Set());
    groups.get(surface).add(face.index);
    chain(face.values.loop,15,'next',null,'FACE '+face.index+' loop chain',loop=>{
      if(visitedLoops.has(loop.index)||loop.values.face!==face.index)
        fail('LOOP '+loop.index+' not uniquely reached from actual FACE');
      visitedLoops.add(loop.index);
      // topology() has checked the reciprocal topology in this LOOP. Do
      // not substitute surface.owner when retaining the actual FIN face.
      let at=loop.values.fin;
      do{
        const fin=typed(at,17,'LOOP FIN');
        if(fins.has(at))fail('FIN '+at+' visited more than once');
        fins.set(at,{face:face.index,loop:loop.index,surface});
        const v=fin.values;
        if(v.edge!==0){
          const e=typed(v.edge,16,'FIN edge');
          if(e.values.owner!==body.index)fail('EDGE '+e.index+' belongs to a different BODY');
        }
        if(v.vertex!==0){
          const x=typed(v.vertex,18,'FIN vertex');
          if(x.values.owner!==body.index)fail('VERTEX '+x.index+' belongs to a different BODY');
        }
        if(v.curve!==0){
          let c=m.get(v.curve);
          const seen=new Set();
          while(c?.type===133){
            if(seen.has(c.index))fail('FIN '+at+' has a cyclic trim basis');
            seen.add(c.index);c=m.get(c.values.basis_curve);
          }
          if(!c)fail('FIN '+at+' has a missing trim curve');
          if(c.type===137&&c.values.surface!==surface)fail('FIN '+at+' trim does not use its actual FACE surface '+surface);
        }
        at=v.forward;
      }while(at!==loop.values.fin);
    });
  }
  if(visitedLoops.size!==all(15).length||fins.size!==all(17).length)
    fail('owned FACE loops do not reach every LOOP and FIN');
  let sharedCarriers=0;
  for(const [id,uses] of groups){
    const head=m.get(id).values.owner;
    if(!uses.has(head))fail('surface '+id+' owner is not a FACE using it');
    if(uses.size===1){
      const v=m.get(head).values;
      if(v.next_on_surface!==0||v.previous_on_surface!==0)
        fail('surface '+id+' singleton has nonnull FACE sharing links');
      continue;
    }
    const walked=new Set();
    let at=head;
    do{
      if(!uses.has(at)||walked.has(at))fail('surface '+id+' has a foreign or short FACE ring');
      walked.add(at);
      const next=m.get(at).values.next_on_surface;
      if(!uses.has(next)||m.get(next).values.previous_on_surface!==at)
        fail('surface '+id+' has nonreciprocal FACE sharing links');
      at=next;
    }while(at!==head);
    if(walked.size!==uses.size)fail('surface '+id+' FACE ring does not cover its complete roster');
    sharedCarriers++;
  }
  return {body:body.index,faces:faces.length,loops:visitedLoops.size,
    sharedCarriers,singleCarriers:groups.size-sharedCarriers,fins};
}


return {topology,census,verifyNativeOwnership};
});
