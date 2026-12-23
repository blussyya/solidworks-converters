'use strict';

/* Literal boundary check for a rectangular solid, a bored prism or a coaxial tube.
 * Read parsed words, not the normalized curves and surfaces used by the mesher.
 */
const {topology}=require('../parasolid/topology');

const ONE=1n<<1074n, ZERO=[0n,0n,0n];
const exactBits=new DataView(new ArrayBuffer(8));
function need(condition,reason){
  if(!condition)throw Error('strict native analytic solid: '+reason);
}
function exact(x){
  need(Number.isFinite(x),'nonfinite geometry word');
  exactBits.setFloat64(0,x);
  const w=exactBits.getBigUint64(0),e=(w>>52n)&2047n,t=w&((1n<<52n)-1n);
  // The integer counts units of 2^-1074.
  const n=e===0n?t:(t+(1n<<52n))<<(e-1n);
  return (w>>63n)?-n:n;
}
function vec(x){
  need(Array.isArray(x)&&x.length===3,'missing vector');
  return x.map(exact);
}
const add=(p,q)=>p.map((v,i)=>v+q[i]);
const sub=(p,q)=>p.map((v,i)=>v-q[i]);
const mul=(p,m)=>p.map(v=>v*m);
const dot=(p,q)=>p.reduce((u,v,i)=>u+v*q[i],0n);
const cross=(p,q)=>[p[1]*q[2]-p[2]*q[1],p[2]*q[0]-p[0]*q[2],p[0]*q[1]-p[1]*q[0]];
const sq=p=>dot(p,p),nil=p=>p.every(v=>!v),abs=x=>x<0n?-x:x;
const sign=x=>x>0n?1n:x<0n?-1n:0n;
const eq=(a,b)=>nil(sub(a,b));
const key=p=>p.join(',');
const flat=(p,axis)=>p.map((v,i)=>i===axis?0n:v);
function axisOf(p){
  need(sq(p)===ONE*ONE&&p.filter(v=>v!==0n).length===1,'non-cardinal reference frame');
  return p.findIndex(v=>v!==0n);
}
function sense(x){
  need(x==='+'||x==='-','missing sense');
  return x==='+'?1n:-1n;
}
function coefficient(x){
  if(!x)return {integer:'0',powerOfTwo:0};
  const a=abs(x),shift=(a&-a).toString(2).length-1;
  return {integer:(x>>BigInt(shift)).toString(),powerOfTwo:shift-3*1074};
}
function estimate({integer,powerOfTwo}){
  const v=BigInt(integer),a=abs(v),k=Math.max(0,a.toString(2).length-53);
  return Number(a>>BigInt(k))*Number(sign(v))*2**(powerOfTwo+k);
}

/* On success, 6*volume = sixA + sixB*pi in cubic metres. The estimate is rounded.
 * This checks the literals and supports before STEP conversion, not serialized STEP or STL.
 */
function verifyAnalyticSolid(parsed){
  need(parsed&&!parsed.error&&!parsed.hidden?.length&&Array.isArray(parsed.nodes),'incomplete or filtered section');
  const graph=topology(parsed);
  need(graph.errors.length===0,graph.errors[0]||'topology');
  const all=new Map(parsed.nodes.map(n=>[n.index,n])),groups=new Map();
  need(all.size===parsed.nodes.length,'duplicate node index');
  for(const n of all.values()){
    if(!groups.has(n.name))groups.set(n.name,[]);
    groups.get(n.name).push(n);
  }
  const list=name=>groups.get(name)||[];
  function get(i,...names){
    const n=all.get(i);
    need(n&&names.includes(n.name),names.join('/')+' expected at '+i);
    return n;
  }
  function chain(i,name,next,prev){
    const seen=new Set(),out=[];let last=0;
    while(i){
      const n=get(i,name);
      need(!seen.has(i)&&(!prev||n.values[prev]===last),name+' broken chain');
      seen.add(i);out.push(n);last=i;i=n.values[next];
    }
    return out;
  }
  const complete=(nodes,name)=>nodes.length===list(name).length;
  const bodies=list('BODY');
  need(bodies.length===1&&bodies[0].values.body_type===1,'one solid BODY required');
  const b=bodies[0],bv=b.values,regions=chain(bv.region,'REGION','next','previous');
  need(complete(regions,'REGION')&&regions.length===2,'one solid and one void region required');
  const shells=new Map();
  for(const r of regions){
    const v=r.values,s=chain(v.shell,'SHELL','next');
    need(v.body===b.index&&s.length===1&&!shells.has(v.type),'invalid region shell route');
    need(s[0].values.region===r.index&&(s[0].values.body===0||s[0].values.body===b.index),'shell owner');
    shells.set(v.type,s[0]);
  }
  const solid=shells.get('S'),outside=shells.get('V');
  need(solid&&outside&&solid.index!==outside.index&&bv.shell===solid.index&&list('SHELL').length===2,'solid/void shell routes');
  const outward=chain(solid.values.face,'FACE','next','previous'),
        inward=chain(outside.values.front_face,'FACE','next_front','previous_front');
  need(complete(outward,'FACE')&&complete(inward,'FACE')&&outward.length>0&&
    outward.every(f=>f.values.shell===solid.index&&f.values.front_shell===outside.index)&&
    !solid.values.front_face&&!outside.values.face,'incomplete face rosters');
  const edges=chain(bv.edge,'EDGE','next','previous'),vertices=chain(bv.vertex,'VERTEX','next','previous');
  need(complete(edges,'EDGE')&&complete(vertices,'VERTEX'),'incomplete edge/vertex roster');
  const points=new Map(),used=new Map(edges.map(e=>[e.index,[]]));
  for(const n of [...outward,...edges,...vertices])
    need(n.values.tolerance===null,'non-null or absent '+n.name+' precision');
  for(const v of vertices){
    const p=get(v.values.point,'POINT');
    need(v.values.owner===b.index&&p.values.owner===v.index,'point owner');
    points.set(v.index,vec(p.values.pvec));
  }
  need(new Set([...points.values()].map(key)).size===points.size,'coincident vertices');
  const loopSet=new Set(),finSet=new Set(),atVertex=new Map(),planes=[],walls=[];
  for(const f of outward){
    const s=get(f.values.surface,'PLANE','CYLINDER'),sv=s.values;
    need(sv.owner===f.index,'surface owner');
    const isPlane=s.name==='PLANE',n=vec(isPlane?sv.normal:sv.axis),x=vec(sv.x_axis),
          axis=axisOf(n),origin=vec(sv.pvec),m=sense(f.values.sense)*sense(sv.sense);
    need(sq(x)===ONE*ONE&&dot(n,x)===0n,'non-orthogonal surface frame');
    const dir=sign(n[axis])*m, rings=[],polygons=[];
    const loops=chain(f.values.loop,'LOOP','next');
    need(loops.length>0,'face without boundary');
    for(const l of loops){
      need(l.values.face===f.index&&!loopSet.has(l.index),'loop owner');
      loopSet.add(l.index);
      let i=l.values.fin;const pts=[],lineEdges=[];
      do{
        const fin=get(i,'FIN'),fv=fin.values,peer=get(fv.other,'FIN'),pv=peer.values;
        need(!finSet.has(i)&&fv.loop===l.index&&fv.other!==i&&pv.other===i&&pv.edge===fv.edge&&
          fv.curve===0&&pv.curve===0&&sense(pv.sense)===-sense(fv.sense),'invalid or separate FIN curves');
        finSet.add(i);
        if(fv.vertex){
          if(!atVertex.has(fv.vertex))atVertex.set(fv.vertex,new Set());
          atVertex.get(fv.vertex).add(i);
        }
        const e=get(fv.edge,'EDGE'),ev=e.values,c=get(ev.curve,'CIRCLE','LINE'),cv=c.values;
        need(ev.owner===b.index&&ev.fin===(fv.sense==='+'?i:peer.index)&&cv.owner===e.index,'edge carrier ownership');
        const uses=used.get(e.index);
        need(uses,'edge missing from BODY');
        uses.push({face:f.index,isPlane});
        const cs=sense(cv.sense)*sense(fv.sense);
        need(get(get(fv.forward,'FIN').values.other,'FIN').values.vertex===fv.vertex,'disconnected FIN endpoints');
        if(c.name==='LINE'){
          need(isPlane&&fv.vertex&&pv.vertex&&fv.vertex!==pv.vertex,'non-planar or open LINE trim');
          const p=points.get(pv.vertex),q=points.get(fv.vertex),o=vec(cv.pvec),d=vec(cv.direction);
          need(p&&q&&!nil(d)&&nil(cross(sub(p,o),d))&&nil(cross(sub(q,o),d))&&
            d[axis]===0n&&o[axis]===origin[axis]&&sign(dot(sub(q,p),d))===cs,'LINE misses its finite trim or support');
          pts.push(p);lineEdges.push(e.index);
        }else{
          need(!fv.vertex&&!pv.vertex&&fv.forward===i&&fv.backward===i,'CIRCLE is not a singleton without endpoints');
          const c=vec(cv.centre),a=vec(cv.normal),u=vec(cv.x_axis),r=exact(cv.radius);
          need(axisOf(a)===axis&&dot(a,u)===0n&&sq(u)===ONE*ONE&&r>0n,'CIRCLE frame/radius');
          need(isPlane?c[axis]===origin[axis]:
            eq(flat(c,axis),flat(origin,axis))&&r===exact(sv.radius),'CIRCLE misses its support');
          rings.push({edge:e.index,c,r,h:c[axis],dir:sign(a[axis])*cs});
        }
        i=fv.forward;
      }while(i!==l.values.fin);
      if(pts.length){
        need(pts.length>=3&&new Set(pts.map(key)).size===pts.length,'invalid polygon vertices');
        let area=0n;
        for(let j=0;j<pts.length;j++){
          const p=pts[j],q=pts[(j+1)%pts.length],d=sub(q,p);
          for(let k=0;k<pts.length;k++){
            if(k===j||k===(j+1)%pts.length)continue;
            need(cross(d,sub(pts[k],p))[axis]*dir>0n,'polygon must wind outward and be strictly convex');
          }
          area+=cross(p,q)[axis]*dir;
        }
        polygons.push({pts,lineEdges,area});
      }
    }
    if(isPlane){
      need(polygons.length<=1,'multiple polygon loops are outside the analytic check');
      if(polygons.length){
        need(rings.every(r=>r.dir===-dir),'polygon hole winding');
      }else if(rings.length===1){
        need(rings[0].dir===dir,'disk cap winding');
      }else{
        need(rings.length===2,'expected a disk or annular face');
        rings.sort((a,b)=>a.r<b.r?-1:a.r>b.r?1:0);
        const [inner,outer]=rings;
        need(eq(inner.c,outer.c)&&inner.r<outer.r&&outer.dir===dir&&inner.dir===-dir,'annulus not nested and outward');
      }
      planes.push({id:f.index,axis,h:origin[axis],dir,rings,poly:polygons[0]});
    }else{
      need(!polygons.length&&rings.length===2,'expected one complete cylinder band');
      rings.sort((a,b)=>a.h<b.h?-1:a.h>b.h?1:0);
      const [lo,hi]=rings;
      need(lo.h<hi.h&&lo.dir===m&&hi.dir===-m,'cylinder limits or rim winding');
      walls.push({id:f.index,axis,lo,hi,m,c:flat(origin,axis),r:lo.r});
    }
  }
  need(loopSet.size===list('LOOP').length&&finSet.size===list('FIN').length,'unowned loop or FIN');
  for(const [e,uses] of used){
    const ring=get(get(e,'EDGE').values.curve,'LINE','CIRCLE').name==='CIRCLE';
    need(uses.length===2&&uses[0].face!==uses[1].face&&
      Number(uses[0].isPlane)+Number(uses[1].isPlane)===(ring?1:2),'edge faces do not share the expected boundary');
  }
  for(const v of vertices){
    const fins=atVertex.get(v.index);
    need(fins&&fins.size>=3,'missing vertex incidence');
    let i=v.values.fin;const seen=new Set();
    while(i&&!seen.has(i)){
      need(fins.has(i),'FIN at wrong vertex');seen.add(i);i=get(i,'FIN').values.next_at_vx;
    }
    need(seen.size===fins.size&&(!i||i===v.values.fin),'incomplete vertex FIN roster');
  }
  need(walls.every(w=>w.axis===walls[0].axis),'expected parallel complete cylinder bands');
  const axis=walls[0]?.axis;
  const poly=planes.filter(f=>f.poly),ann=planes.filter(f=>!f.poly),ends=poly.filter(f=>f.axis===axis);
  let a=0n,bpi=0n,kind;
  const wallVolume=w=>w.r*w.r*(w.hi.h-w.lo.h);
  function caps(lo,hi){need(lo.h<hi.h&&lo.dir===-1n&&hi.dir===1n,'cap winding or extent');}
  function matches(x,y){
    return x.length===y.length&&new Set(x).size===x.length&&new Set(y).size===y.length&&x.every(v=>y.includes(v));
  }
  function ringSet(f,w){need(matches(f.rings.map(r=>r.edge),w.map(r=>r.edge)),'cap/shoulder does not own its rims');}
  if(!walls.length){
    // EXP-2356 archive: prove the entire box on its stored binary64 lattice.
    need(planes.length===6&&edges.length===12&&vertices.length===8&&ann.length===0,
      'expected a closed six-plane rectangular solid');
    const coords=[...points.values()],axes=[0,1,2].map(k=>
      [...new Set(coords.map(p=>p[k]))].sort((a,b)=>sign(a-b)>0n?1:a===b?0:-1));
    need(axes.every(v=>v.length===2),'vertices do not form a box lattice');
    const sides=new Set();
    for(const f of planes){
      const side=axes[f.axis].indexOf(f.h);
      need(side>=0&&f.dir===BigInt(2*side-1)&&f.poly.pts.length===4&&
        f.poly.pts.every(p=>p[f.axis]===f.h),'incorrect rectangular support or winding');
      sides.add(f.axis+','+side);
    }
    need(sides.size===6,'rectangular solid repeats a side');
    a=6n*axes.reduce((p,[lo,hi])=>p*(hi-lo),1n);
    kind='rectangular-solid';
  }else if(!poly.length&&walls.length===1){
    const [wall]=walls;
    need(ann.length===2&&wall.m===1n,'expected two disk caps on one outward cylinder');
    const [lo,hi]=ann.slice().sort((a,b)=>Number(sign(a.h-b.h)));
    caps(lo,hi);
    // The disk caps own exactly the two complete rim levels.
    ringSet(lo,[wall.lo]);ringSet(hi,[wall.hi]);
    bpi=6n*wallVolume(wall);kind='cylinder';
  }else if(!poly.length){
    need(walls.length===2&&ann.length===2,'expected a two-wall tube with annular caps');
    walls.sort((a,b)=>Number(a.m-b.m));
    const [inner,outer]=walls;
    need(inner.m===-1n&&outer.m===1n&&inner.r<outer.r&&eq(inner.c,outer.c)&&
      inner.lo.h===outer.lo.h&&inner.hi.h===outer.hi.h,'non-coaxial or disconnected tube');
    ann.sort((a,b)=>a.h<b.h?-1:a.h>b.h?1:0);
    const [lo,hi]=ann;caps(lo,hi);
    ringSet(lo,[inner.lo,outer.lo]);ringSet(hi,[inner.hi,outer.hi]);
    bpi=6n*(wallVolume(outer)-wallVolume(inner));kind='tube';
  }else{
    need(ends.length===2&&walls.every(w=>w.m===-1n),'expected a uniformly extruded plate with bores');
    ends.sort((a,b)=>a.h<b.h?-1:a.h>b.h?1:0);
    const [lo,hi]=ends;caps(lo,hi);
    const height=hi.h-lo.h,foot=hi.poly.pts.map(p=>flat(p,axis));
    need(matches(foot.map(key),lo.poly.pts.map(p=>key(flat(p,axis)))),'different cap footprints');
    need(poly.length===foot.length+2,'plate sides do not match its footprint');
    const sides=new Set();
    for(const s of poly.filter(f=>f!==hi&&f!==lo)){
      need(!s.rings.length&&s.poly.pts.length===4,'non-rectangular plate side');
      const pair=foot.filter(p=>p[s.axis]===s.h);
      need(pair.length===2&&foot.every(p=>(p[s.axis]-s.h)*s.dir<=0n),'side is not an outer support');
      const expected=pair.flatMap(p=>[lo.h,hi.h].map(h=>key(p.map((q,i)=>i===axis?h:q))));
      need(matches(expected,s.poly.pts.map(key)),'side vertices do not span both caps');
      sides.add(pair.map(key).sort().join('/'));
    }
    need(sides.size===foot.length,'plate sides repeat');
    const bores=new Map();
    for(const w of walls){
      const k=key(w.c);
      if(!bores.has(k))bores.set(k,[]);
      bores.get(k).push(w);
    }
    const top=[],bottom=[],shoulders=new Set(),clearance=[];
    for(const segments of bores.values()){
      segments.sort((a,b)=>a.lo.h<b.lo.h?-1:a.lo.h>b.lo.h?1:0);
      const first=segments[0],last=segments.at(-1);
      need(first.lo.h===lo.h&&last.hi.h===hi.h,'bore does not connect both caps');
      bottom.push(first.lo);top.push(last.hi);
      let max=0n;
      for(let j=0;j<segments.length;j++){
        const s=segments[j];if(s.r>max)max=s.r;
        bpi-=6n*wallVolume(s);
        if(!j)continue;
        const prev=segments[j-1],t=s.lo.h;
        need(prev.hi.h===t&&prev.r!==s.r,'bore band height gap, overlap or unresolved same-radius join');
        const matching=ann.filter(f=>f.rings.some(r=>r.edge===prev.hi.edge));
        need(matching.length===1,'missing bore shoulder');
        const f=matching[0];
        need(f.axis===axis&&f.h===t&&f.dir===sign(s.r-prev.r)&&!shoulders.has(f.id),'shoulder axis, height or winding');
        ringSet(f,[prev.hi,s.lo]);shoulders.add(f.id);
      }
      // The largest disk at this center must stay strictly within every side.
      for(let j=0;j<foot.length;j++){
        const p=foot[j],d=sub(foot[(j+1)%foot.length],p),v=cross(d,sub(first.c,p))[axis];
        need(v>0n&&v*v>max*max*sq(d),'bore intersects exterior footprint');
      }
      for(const [c,r] of clearance)
        need(sq(sub(first.c,c))>(max+r)**2n,'bore disks do not have proven separation');
      clearance.push([first.c,max]);
    }
    need(shoulders.size===ann.length,'unrelated annular faces');
    ringSet(lo,bottom);ringSet(hi,top);
    a=3n*hi.poly.area*height;kind='bored-prism';
  }
  // The independent integral must agree, including the signs from the saved face loops.
  let integralA=0n,integralB=0n,planeSum=ZERO,ringSum=ZERO;
  for(const f of planes){
    const dir=ZERO.map((_,i)=>i===f.axis?f.dir:0n);
    if(f.poly){
      integralA+=f.dir*f.h*f.poly.area;planeSum=add(planeSum,mul(dir,f.poly.area));
    }
    for(const r of f.rings){
      integralB+=2n*r.dir*f.h*r.r*r.r;
      ringSum=add(ringSum,mul(dir,r.dir*f.dir*r.r*r.r));
    }
  }
  for(const w of walls)integralB+=4n*w.m*wallVolume(w);
  need(nil(planeSum)&&nil(ringSum)&&a===integralA&&bpi===integralB,'volume decompositions disagree');
  const sixA=coefficient(a),sixB=coefficient(bpi),estimateM3=(estimate(sixA)+Math.PI*estimate(sixB))/6;
  need(estimateM3>0&&Number.isFinite(estimateM3),'volume outside numeric range');
  return {kind,faces:outward.length,loops:loopSet.size,edges:edges.length,vertices:vertices.length,
    volume:{sixA,sixB,estimateM3}};
}
module.exports={verifyAnalyticSolid};
