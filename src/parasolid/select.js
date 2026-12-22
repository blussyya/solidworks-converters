/* The active configuration of a file with no Config-N-ModelHeader (before about SW2020), from the
 * saved display mesh (EXP-094, EXP-098).
 *
 * A configuration matches when its B-rep has as many faces as the display (the native count,
 * before the STEP export splits periodic faces) and its box equals the union of the display's
 * per-face analytic bounds within 1e-8 m. The B-rep box is every vertex (single-vertex loops
 * included: without them 118a3cb0's config 268 is 2 mm off) plus every edge's extremes, after
 * procedural curves are fitted as the STEP export fits them. Lines, circles and ellipses give
 * exact extremes. Other curves give 257 samples, which bound the box from inside. The display pads
 * faces at tolerant vertices (300f9732: 2.5e-8 m), so those parts miss and fall back (EXP-098).
 * Tied configurations in the corpus export identical STEP, but the test can't guarantee that, so
 * several matches are ranked by how well the display mesh's vertices and normals sit on each
 * one's surfaces (meshResidual), and exact ties use the stamped header when available, else the lowest ID. With no match, or no display,
 * the caller keeps the lowest ID.
 *
 * Isomorphic: Node, or a browser script after src/display.js, src/geom/eval.js, src/brep/native.js
 * and src/brep/procedural.js (global SLDPRTSelect). */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('../display'),require('../geom/eval'),require('../brep/native'),require('../brep/procedural'));
  else root.SLDPRTSelect=factory(root.SLDPRTDisplay,root.SLDPRTGeom,root.SLDPRTNative,root.SLDPRTProcedural);
})(typeof self!=='undefined'?self:this,function(display,G,native,Procedural){
'use strict';
const BAR=1e-8,SAMPLES=256,TAU=2*Math.PI;

function grow(b,p){for(let k=0;k<3;k++){if(p[k]<b.min[k])b.min[k]=p[k];if(p[k]>b.max[k])b.max[k]=p[k];}}
const empty=()=>({min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]});
const gap=(a,b)=>Math.max(...[0,1,2].flatMap(k=>[Math.abs(a.min[k]-b.min[k]),Math.abs(a.max[k]-b.max[k])]));

/* Union of the display's per-face bounds, or null when any face lacks them. */
function displayBox(d){
  if(!d.faces.length||d.faces.some(f=>!f.bounds))return null;
  const b=empty();for(const f of d.faces){grow(b,f.bounds.min);grow(b,f.bounds.max);}
  return b;
}

/* An edge's parameter range on its curve (same as brep/volume.js edgePath). */
function range(e,V){
  const c=e.curve.type==='trimmed'?e.curve.basis:e.curve;
  if(e.t0!==undefined&&e.t1!==undefined)return {c,t0:e.t0,t1:e.t1};
  const periodic=c.type==='circle'||c.type==='ellipse';
  if(!e.v){const [a,b]=G.curveRange(c);
    if(periodic)return {c,t0:a,t1:a+(e.sameSense?TAU:-TAU)};
    return e.sameSense?{c,t0:a,t1:b}:{c,t0:b,t1:a};}
  const ps=V.get(e.v[0]).p,pe=V.get(e.v[1]).p;
  let ts=G.curveProject(c,ps).t,te=G.curveProject(c,pe).t;
  if(periodic){
    if(e.v[0]===e.v[1])te=ts+(e.sameSense?TAU:-TAU);
    else if(e.sameSense){while(te<=ts)te+=TAU;}else{while(te>=ts)te-=TAU;}
  }
  return {c,t0:ts,t1:te};
}

/* Grow b by an edge's points: its ends, plus each coordinate's turning points on a circle or
 * ellipse inside the edge's range, or samples on any other curve. */
function edgeExtremes(b,r){
  const {c,t0,t1}=r,lo=Math.min(t0,t1),hi=Math.max(t0,t1);
  grow(b,G.curvePoint(c,t0));grow(b,G.curvePoint(c,t1));
  if(c.type==='line')return;
  if(c.type==='circle'||c.type==='ellipse'){
    const {x,y}=G.frame(c.n,c.x),r1=c.type==='circle'?c.r:c.r1,r2=c.type==='circle'?c.r:c.r2;
    for(let k=0;k<3;k++){
      const t=Math.atan2(r2*y[k],r1*x[k]);
      for(const u of [t,t+Math.PI]){const v=lo+(((u-lo)%TAU)+TAU)%TAU;if(v<=hi)grow(b,G.curvePoint(c,v));}
    }
    return;
  }
  for(let i=1;i<SAMPLES;i++)grow(b,G.curvePoint(c,t0+(t1-t0)*i/SAMPLES));
}

/* {faces, box} of a parsed partition as the STEP export builds it (hidden bodies left out,
 * intersection and blend geometry fitted). Single-vertex loops are in the native vertex map only. */
function brepBox(parsed){
  const n=native.build(parsed),m=Procedural.resolve(n),b=empty();
  for(const v of n.vertices.values())grow(b,v.p);
  for(const e of m.edges.values()){
    if(!e.curve)continue;
    edgeExtremes(b,range(e,m.vertices));
  }
  return {faces:m.faces.length,box:b,model:m};
}

/* How far the display mesh is from a B-rep, as {pos, ang}: per display face, up to PER_FACE of its
 * vertices are checked against each B-rep surface for distance (m) and for the angle between the
 * surface normal and the stored mesh normal (rad, either sign). Each display face takes the surface
 * that keeps every checked vertex within BAR and has the smallest worst angle, else the closest one;
 * the part's result is the worst face. Positions alone can't separate a 1 mm chamfer from a 1 mm
 * fillet: the flat chamfer is meshed from its corners, which lie on the fillet's cylinder too, but
 * its normals are 45 degrees off the cylinder's there. Surfaces count as unbounded, so this only
 * ranks configurations that passed the box test. On the SW2011 cubes the mesh normals are within
 * 2.2e-7 rad of their own surfaces (EXP-098). */
const PER_FACE=8,NEAR=3,PREFILTER=1e-6;
function meshResidual(d,m){
  const at=(s,p,nd)=>{let r;try{r=G.surfaceDistance(s,p);}catch(_){return {pos:Infinity,ang:Math.PI/2};}
    const c=r.n?Math.min(1,Math.abs(G.dot(r.n,nd))/Math.hypot(...nd)):0;return {pos:Math.abs(r.d),ang:Math.acos(c)};};
  // Each display face gets a B-rep face of its own (a one-to-one assignment). Letting several
  // display faces share one surface made a plain cube with a split line fit a filleted cube: both
  // halves of the split face sat on one of the fillet cube's planes (C18 vs C03, EXP-102).
  const edges=[];
  for(const f of d.faces){
    const n=f.vertices.length/3,row=[];edges.push(row);if(!n)continue;
    const k=Math.min(n,PER_FACE),pts=[];
    for(let i=0;i<k;i++){const j=3*Math.floor(i*n/k);pts.push({p:[f.vertices[j],f.vertices[j+1],f.vertices[j+2]],n:[f.normals[j],f.normals[j+1],f.normals[j+2]]});}
    // surfaces through the first vertex, or the NEAR closest when none is
    const first=m.faces.map((b,bi)=>({bi,s:b.surface,pos:at(b.surface,pts[0].p,pts[0].n).pos})).sort((x,y)=>x.pos-y.pos);
    for(const t of first.filter((x,i)=>x.pos<=PREFILTER||i<NEAR)){
      const r=pts.map(q=>at(t.s,q.p,q.n));row.push({bi:t.bi,pos:Math.max(...r.map(x=>x.pos)),ang:Math.max(...r.map(x=>x.ang))});
    }
  }
  const used=edges.map((r,i)=>r.length?i:-1).filter(i=>i>=0);
  // Is there an assignment using only edges that pass ok? Augmenting paths found breadth-first,
  // without recursion: the recursive form overflowed the stack near 10,000 faces (EXP-106).
  const assign=ok=>{const owner=new Map();
    for(const start of used){
      const from=new Map([[start,null]]),queue=[start];let end=null;
      for(let q=0;q<queue.length&&end===null;q++){const i=queue[q];
        for(const e of edges[i]){if(!ok(e)||from.has('b'+e.bi))continue;from.set('b'+e.bi,i);
          if(!owner.has(e.bi)){end=e.bi;break;}
          const j=owner.get(e.bi);if(!from.has(j)){from.set(j,'b'+e.bi);queue.push(j);}}}
      if(end===null)return false;
      for(let b=end;b!==null;){const i=from.get('b'+b);const prev=from.get(i);owner.set(b,i);b=prev===null?null:Number(prev.slice(1));}
    }
    return true;};
  // smallest worst distance any assignment reaches, then the smallest worst angle within it
  const lowest=(vals,ok)=>{vals=[...new Set(vals)].sort((x,y)=>x-y);let lo=0,hi=vals.length-1;
    if(hi<0||!ok(vals[hi]))return Infinity;
    while(lo<hi){const mid=(lo+hi)>>1;if(ok(vals[mid]))hi=mid;else lo=mid+1;}return vals[lo];};
  const all=edges.flat(),pos=lowest(all.map(e=>e.pos),T=>assign(e=>e.pos<=T));
  if(pos===Infinity)return {pos,ang:Math.PI/2};
  const P=Math.max(pos,BAR),ang=lowest(all.filter(e=>e.pos<=P).map(e=>e.ang),A=>assign(e=>e.pos<=P&&e.ang<=A));
  return {pos,ang};
}
/* a beats b: both within BAR and a's angle is smaller, or a is closer. */
function better(a,b){
  if(a.pos<=BAR&&b.pos<=BAR)return a.ang<b.ang;
  return a.pos<b.pos;
}

/* EXP-131: older CMgrHdr2 has one flagged dmConfigHeader_c. Trust it only
 * when the unique matching ModelStamps value agrees. Unknown layouts abstain. */
function stampedId(streams){
  if(!streams)return null;
  const h=streams['Contents/CMgrHdr2']||streams.CMgrHdr2,m=streams.ModelStamps;
  if(!h||!m||m.length!==12)return null;
  const view=new DataView(h.buffer,h.byteOffset,h.byteLength);
  const stamp=new DataView(m.buffer,m.byteOffset,m.byteLength).getUint32(4,true);
  let at=0,active=null,matched=null;
  const tag=s=>{
    for(let i=0;i<s.length;i++)if(h[at++]!==s.charCodeAt(i))return false;
    return true;
  };
  const word=()=>{const n=view.getUint32(at,true);at+=4;return n;};
  const string=()=>{
    if(!tag('\xff\xfe\xff')||at>=h.length||h[at]===255)return false;
    const length=h[at++];
    at+=2*length;
    return at<=h.length;
  };
  if(!stamp||!tag('\xff\xff\x01\x00\x13\x00dmConfigMgrHeader_c')||at+2>h.length)return null;
  const count=view.getUint16(at,true);at+=2;
  if(!tag('\xff\xff\x01\x00\x10\x00dmConfigHeader_c'))return null;
  const seen=new Set();
  for(let i=0;i<count;i++){
    if(i&&!tag('\x03\x80'))return null;
    if(at+4>h.length)return null;
    const flag=word();
    if(flag>1||!string()||at+8>h.length)return null;
    const id=word(),value=word();
    if(seen.has(id))return null;
    seen.add(id);
    if(flag){if(active!==null)return null;active=id;}
    if(value===stamp){if(matched!==null)return null;matched=id;}
    if(!string())return null;
    at+=8;
    if(!string()||!string())return null;
    at+=4;
  }
  return at+4===h.length&&active===matched?active:null;
}

/* candidates: [{name, parsed}] in ascending ID order. Returns {name|null, matches, rows}. */
function choose(raw,candidates,inflateRaw,inflateZlib,streams){
  const d=display.parseSLDPRT(raw,inflateRaw,inflateZlib),want=displayBox(d),rows=[];
  if(!want)return {name:null,matches:[],rows,reason:'no display bounds'};
  for(const c of candidates){
    const row={name:c.name};rows.push(row);
    if(!c.parsed||c.parsed.error){row.error=c.parsed?String(c.parsed.error):'unreadable';continue;}
    try{const r=brepBox(c.parsed);row.faces=r.faces;if(r.faces===d.faces.length){row.gap=gap(r.box,want);row.model=r.model;}}
    catch(e){row.error=e.message;}
  }
  const fits=rows.filter(r=>r.gap<=BAR),matches=fits.map(r=>r.name);
  // Face count and box can tie different shapes (EXP-098: cubes with a fillet, a chamfer or
  // 3-5 mm holes all pass). The mesh residual breaks the tie; only identical finite scores may use the header.
  let pick=fits[0],tieBreak;
  if(fits.length>1){
    for(const r of fits)try{r.residual=meshResidual(d,r.model);}catch(e){r.residual={pos:Infinity,ang:Math.PI/2};}
    for(const r of fits)if(better(r.residual,pick.residual))pick=r;
    const {pos,ang}=pick.residual;
    const tied=fits.filter(r=>r.residual.pos===pos&&r.residual.ang===ang);
    if(tied.length>1&&Number.isFinite(pos)&&Number.isFinite(ang)){
      const id=stampedId(streams);
      const marked=id===null?null:tied.find(r=>r.name==='Contents/Config-'+id+'-Partition'||r.name==='Config-'+id+'-Partition');
      if(marked){pick=marked;tieBreak='CMgrHdr2';}
    }
  }
  for(const r of rows)delete r.model;
  return {name:pick?pick.name:null,matches,rows,displayFaces:d.faces.length,tieBreak};
}


/* The widths and trailers are from the checked CMgrHdr2 rows in EXP-191.
 * Sizing alone never selects a row: every row and its marker must parse. */
function activeRows(bytes){
  const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const marker=(at,s)=>at>=0&&at+s.length<=bytes.length&&[...s].every((c,i)=>bytes[at+i]===c.charCodeAt(0));
  if(!marker(0,'\xff\xff\x01\x00\x13\x00dmConfigMgrHeader_c')||
     !marker(27,'\xff\xff\x01\x00\x10\x00dmConfigHeader_c'))return null;
  const count=d.getUint16(25,true);
  if(!count||count>Math.floor((bytes.length-49)/24))return null;
  const alternatives=[];
  for(const [extra,footer] of [[0,0],[4,4],[4,12],[8,12],[16,8],[16,12]]){
    let at=49;
    const u8=()=>d.getUint8(at++);
    const u16=()=>{const v=d.getUint16(at,true);at+=2;return v;};
    const u32=()=>{const v=d.getUint32(at,true);at+=4;return v;};
    const str=()=>{
      let n=u8(),width=1;
      if(n===255){
        n=u16();
        if(n===65534){width=2;n=u8();if(n===255)n=u16();}
        if(n===65535)n=u32();
      }
      at+=n*width;
      if(at>bytes.length)throw Error('string outside row');
    };
    try{
      const rows=[],ids=new Set();
      for(let i=0;i<count;i++){
        const flag=u32();
        str();
        const id=u32(),stamp=u32();
        if(flag>1||ids.has(id))throw Error('invalid flag or duplicate row');
        ids.add(id);
        str();u32();u32();str();str();at+=extra;
        if(i+1<count&&u16()!==0x8003)throw Error('row separator');
        rows.push({flag,id,stamp});
      }
      if(at+footer===bytes.length)alternatives.push(rows);
    }catch(_){/* A row grammar must consume the frame exactly. */}
  }
  return alternatives.length===1?alternatives[0]:null;
}

/* No bounds, saved mesh, rollback, or geometry identity enters this decision.
 * EXP-2356 uses a complete flagged row for older files, plus an identical
 * ModelHeader in Header2 when numbered ModelHeaders are present. */
function chooseNative(streams,candidates){
  const fail=why=>{throw Error('strict native configuration: '+why);};
  const names=Object.keys(streams);
  const one=label=>{
    const m=names.filter(name=>name.toLowerCase().replace(/^contents\//,'')===label.toLowerCase());
    if(m.length>1)fail('duplicate '+label+' stream');
    return m.length===1?streams[m[0]]:undefined;
  };
  const cmgr=one('CMgrHdr2'),rows=cmgr&&activeRows(cmgr);
  if(!rows)fail('unrecognised or missing CMgrHdr2; no independently selected configuration');
  const active=rows.filter(r=>r.flag===1);
  if(active.length!==1)fail('expected one active CMgrHdr2 row');
  const id=active[0].id,numbers=new Set();
  let selected;
  for(const name of candidates){
    const m=/^(?:Contents\/)?Config-(\d+)-Partition$/i.exec(name);
    if(!m||Number(m[1])>0xffffffff||numbers.has(Number(m[1])))fail('ambiguous numbered partitions');
    numbers.add(Number(m[1]));
    if(Number(m[1])===id)selected=name;
  }
  if(!selected)fail('active Config-'+id+' has no compatible Partition');
  const h2=one('Header2'),headers=new Map();
  for(const name of names){
    const m=/^(?:Contents\/)?Config-(\d+)-ModelHeader$/i.exec(name);
    if(!m)continue;
    const n=Number(m[1]);
    if(n>0xffffffff||headers.has(n))fail('ambiguous numbered ModelHeaders');
    headers.set(n,streams[name]);
  }
  if(headers.size){
    const matches=[...headers].filter(([,b])=>h2?.length&&b.length===h2.length&&b.every((v,i)=>v===h2[i]));
    if(matches.length!==1||matches[0][0]!==id)fail('Header2 does not uniquely confirm active Config-'+id);
  }
  const stamps=one('ModelStamps');
  if(stamps?.length===12){
    const stamp=new DataView(stamps.buffer,stamps.byteOffset,stamps.byteLength).getUint32(4,true);
    const matches=stamp?rows.filter(r=>r.stamp===stamp):[];
    if(matches.length===1&&matches[0].id!==id)fail('ModelStamps conflicts with active Config-'+id);
  }
  return {name:selected,by:headers.size?'flag-and-header':'flag'};
}


return {choose,chooseNative,displayBox,brepBox,meshResidual,BAR};
});
