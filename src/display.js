/* DisplayLists reader: the saved tessellation of every face, modern and SW2011 legacy.
 *
 * Isomorphic (Node + browser). For the record grammar see docs/format/displaylists.md.
 * Geometry uses the serialized strip lengths and Block1 edge annotations, never fan or loop
 * guesses. Unknown fields are kept raw. No B-rep reconstruction, welding, healing or writing.
 *
 * Code moved verbatim from parser/v0.3 (2026-09-26 revision); only the module wiring changed.
 */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./container/modern'),require('./container/ole'));
  else root.SLDPRTDisplay=factory(root.SLDPRTModern,root.SLDPRTOLE);
})(typeof self!=='undefined'?self:this,function(container,ole){
  'use strict';
  function reader(input){
    const b=input instanceof Uint8Array?input:new Uint8Array(input),d=new DataView(b.buffer,b.byteOffset,b.byteLength);
    function bound(o,n){if(!Number.isSafeInteger(o)||!Number.isSafeInteger(n)||o<0||n<0||o+n>b.length)throw Error('Out of bounds at '+o);}
    const u=o=>(bound(o,4),d.getUint32(o,true));
    const f64=o=>(bound(o,8),d.getFloat64(o,true));
    function arr(o,stride,kind){
      bound(o,16);const h=[u(o),u(o+4),u(o+8),u(o+12)];
      if(h[0]!==stride||h[1]!==kind||h[2]!==2)throw Error('Unexpected array header at '+o);
      const bytes=stride*h[3];bound(o+16,bytes);return {offset:o,header:h,end:o+16+bytes};
    }
    const words=a=>Array.from({length:a.header[3]},(_,i)=>u(a.offset+16+4*i));
    function floats(a){
      const n=a.header[0]*a.header[3]/4,out=new Float32Array(n);
      for(let i=0;i<n;i++){out[i]=d.getFloat32(a.offset+16+4*i,true);if(!Number.isFinite(out[i]))throw Error('Nonfinite float at '+(a.offset+16+4*i));}
      return out;
    }
    return {b,d,bound,u,f64,arr,words,floats};
  }
  // Three layouts of the bounding record and the head of the surface record (EXP-116):
  //   A  132-byte bounding record, then the [8,100,2] array, a u32 flag and the [12,100,2] arrays
  //   B  140-byte record: a float64 at +92 equal to twice the radius, the rest moved by 8 (190 faces in 3 files)
  //   C  SolidWorks 2025 and 2026 saves: +128 is 0 and the [8,100,2] array is missing (4,432 faces in 18 files)
  // Each is told apart by its own structure, not by the file's version: one file at DisplayLists
  // 18000 (a 2025 save) is all layout A.
  function recordLayout(r,start){
    const isArr=(o,stride,kind)=>{try{r.arr(o,stride,kind);return true;}catch(e){return false;}};
    if(isArr(start+132,8,100))return {layout:'A',size:132,a8:start+132};
    try{if(Math.abs(r.f64(start+92)-2*r.f64(start+84))<=1e-12*Math.max(1,Math.abs(r.f64(start+92)))&&isArr(start+140,8,100))return {layout:'B',size:140,a8:start+140};}catch(e){}
    try{if(r.u(start+128)===0&&r.u(start+132)===1&&isArr(start+136,12,100))return {layout:'C',size:132,a8:null};}catch(e){}
    r.arr(start+132,8,100);   // none fits: report the layout A failure, as before
  }
  // EXP-140: a cosmetic thread can interrupt a layout A face before its ID.
  // Walk the nested strip arrays. Do not search arbitrary appearance bytes for tags.
  function afterThread(r,start,limit){
    const header=[1,96,2, 4,100,2,2,1,1, 4,100,1,2,1,0, 2];
    if(header.some((v,i)=>r.u(start+4*i)!==v))throw Error('Unknown thread prefix');
    const strips=r.arr(start+4*header.length,4,8);
    if(strips.header[3]!==2)throw Error('Unknown thread strips');
    const pos=r.arr(strips.end,12,100),norm=r.arr(pos.end,12,100);
    const lengths=r.words(strips);
    if(lengths.some(n=>n<3)||lengths[0]+lengths[1]!==pos.header[3]||norm.header[3]!==pos.header[3])
      throw Error('Invalid thread array counts');
    // Marker, nine doubles (including unset values), two zero words, then the face ID.
    const id=norm.end+84;
    if(id+100>limit||r.u(norm.end)!==1||r.u(id-8)!==0||r.u(id-4)!==0||
       !r.u(id)||r.u(id+28)!==4002||!r.u(id+96))
      throw Error('Invalid thread face trailer');
    const axis=[4,12,20].map(k=>r.f64(id+k));
    if(!axis.every((x,i)=>x===r.f64(norm.end+4+8*i))||!(Math.abs(Math.hypot(...axis)-1)<1e-8))
      throw Error('Inconsistent thread axis');
    return id;
  }
  function metadata(r,start,limit){
    const L=recordLayout(r,start),a8=L.a8===null?null:r.arr(L.a8,8,100),at=a8?a8.end:start+L.size;
    const flag=r.u(at),positions=r.arr(at+4,12,100),normals=r.arr(positions.end,12,100);
    let o=normals.end,scalarFlag=r.u(o);o+=4;const scalarArrays=[];
    if(scalarFlag===1)for(let i=0;i<2;i++){const a=r.arr(o,4,100);scalarArrays.push({offset:o,values:r.floats(a)});o=a.end;}
    else if(scalarFlag!==0)throw Error('Unknown optional-scalar flag at '+(o-4));
    const reserved=[r.u(o),r.u(o+4),r.u(o+8)];o+=12;
    const thread=L.layout==='A'&&reserved[0]===1&&reserved[1]===96&&reserved[2]===2;
    if(thread)o=afterThread(r,o-12,limit);
    // Other nonzero prefixes can introduce appearance data instead of an ID block.
    else if(reserved.some(x=>x!==0))throw Error('Metadata has no id block (reserved words '+reserved.join(',')+')');
    const rawId=r.u(o),direction=[r.f64(o+4),r.f64(o+12),r.f64(o+20)];o+=28;
    const typeTag=r.u(o),parameters=Array.from({length:8},(_,i)=>r.f64(o+4+i*8)),count=r.u(o+68);
    if(typeTag<4001||typeTag>4010)throw Error('Unknown surface tag '+typeTag+' at '+o);  // tags seen: 4001-4010
    r.bound(o+72,count*8);const end=o+72+count*8;if(end>limit)throw Error('Metadata overlaps next geometry record');
    const edgeRecords=Array.from({length:count},(_,i)=>({id:r.u(o+72+i*8),typeTag:r.u(o+76+i*8)}));
    return {offset:o,end,rawId,typeTag,direction,parameters,edgeRecords,layout:L.layout,
      opaquePrefixRange:[start,start+L.size],auxiliaryArrays:(a8?[a8,positions,normals]:[positions,normals]).map(a=>({...a,raw:r.b.slice(a.offset+16,a.end)})),auxiliaryFlag:flag,scalarFlag,scalarArrays,reserved};
  }
  function extractDisplayLists(input,legacy=false){
    const r=reader(input),faces=[],rejected=[],warnings=[],overlays=[];let totalVertices=0;
    const sig=new Uint8Array([4,0,0,0,8,0,0,0,2,0,0,0]);
    for(const off of container.findAll(r.b,sig)){
      let pre,pos;
      try{pre=r.arr(off,4,8);pos=r.arr(pre.end,12,100);}catch(e){continue;}
      try{
        const normals=r.arr(pos.end,12,100);
        // Parasolid-9-era legacy files (plate4) have no Block1/2/3: the face's bounding record follows
        // the normals directly, starting with u32 0, 1, 1. There are then no edge annotations.
        const bare=legacy&&normals.end+12<=r.b.length&&r.u(normals.end)===0&&r.u(normals.end+4)===1&&r.u(normals.end+8)===1;
        // Cosmetic thread: a cylinder band at the thread's minor diameter with u32 1 where Block1
        // would start. Drawn over a face, not a face itself, so it stays out of the mesh (EXP-084).
        if(!legacy&&normals.end+4<=r.b.length&&r.u(normals.end)===1){overlays.push({offset:off,kind:'cosmetic thread',stripLengths:r.words(pre),vertexCount:pos.header[3]});continue;}
        const empty=o=>({offset:o,header:[0,0,0,0],end:o});
        const b1=bare?empty(normals.end):r.arr(normals.end,4,8),b2=bare?empty(normals.end):r.arr(b1.end,4,8),b3=bare?empty(normals.end):r.arr(b2.end,1,8);
        const stripLengths=r.words(pre),tokens=r.words(b1),lengths=r.words(b2),vc=pos.header[3];
        if(!stripLengths.length||stripLengths.some(n=>n<3)||stripLengths.reduce((a,b)=>a+b,0)!==vc)throw Error('Invalid strip-length partition');
        if(normals.header[3]!==vc)throw Error('Array count mismatch');
        if(!bare&&lengths.length!==stripLengths.length)throw Error('Array count mismatch');
        if(!bare&&(stripLengths.some((n,i)=>lengths[i]!==2*n-2)||lengths.reduce((a,b)=>a+b,0)!==tokens.length))throw Error('Invalid Block1/Block2 lengths');
        if(!bare&&b3.header[3]!==tokens.length)throw Error('Block3 count mismatch');
        if(totalVertices+vc>2000000||faces.length>=50000)throw Error('Geometry resource limit exceeded');
        totalVertices+=vc;
        const vertices=r.floats(pos),ns=r.floats(normals);
        for(let i=0;i<ns.length;i+=3)if(Math.abs(Math.hypot(ns[i],ns[i+1],ns[i+2])-1)>0.001)throw Error('Invalid normal');
        const indices=[],edgeAnnotations=[],controls=[];let v=0,t=0;
        stripLengths.forEach((n,s)=>{
          if(bare){for(let i=2;i<n;i++)indices.push(...(i%2===0?[v+i-2,v+i-1,v+i]:[v+i-1,v+i-2,v+i]));v+=n;return;}
          // Control 1 on every modern and SW2011 strip. Control 0 appears in chainwheel (pre-2011), only on
          // 3-vertex strips, i.e. single triangles; its meaning beyond that is not established.
          const control=tokens[t++];if(control!==1&&!(control===0&&n===3))throw Error('Unsupported strip control');controls.push(control);
          const add=(a,b)=>edgeAnnotations.push({strip:s,vertices:[a,b],tokenOffset:b1.offset+16+4*t,id:tokens[t++]});
          // A control-0 strip (one triangle, pre-2011) lists its edges as (v,v+2), (v,v+1), (v+1,v+2):
          // the first two are swapped against a control-1 strip. Read in the usual order, 274 boundary
          // edges of chainwheel lose their ids and 141 of its 189 faces don't close; swapped, all 189
          // close and match the native loops (EXP-117).
          if(control===0){add(v,v+2);add(v,v+1);add(v+1,v+2);indices.push(v,v+1,v+2);v+=n;return;}
          add(v,v+1);
          for(let i=2;i<n;i++){
            indices.push(...(i%2===0?[v+i-2,v+i-1,v+i]:[v+i-1,v+i-2,v+i]));
            add(v+i-2,v+i);add(v+i-1,v+i);
          }
          v+=n;
        });
        const bytes=r.b.slice(b3.offset+16,b3.end);
        if(bytes.some(x=>x!==0))warnings.push({offset:b3.offset,message:'Block3 contains nonzero bytes; semantics unvalidated'});
        faces.push({offset:off,geometryEnd:b3.end,offsets:{stripLengths:pre.offset,positions:pos.offset,normals:normals.offset,block1:b1.offset,block2:b2.offset,block3:b3.offset},
          vertexCount:vc,stripLengths,vertices,normals:ns,triangleIndices:new Uint32Array(indices),stripControls:controls,
          edgeAnnotations,block1:new Uint32Array(tokens),block2:new Uint32Array(lengths),block3:bytes,
          boundaryCycles:null,boundaryError:bare?'No edge table in this layout':null,metadata:null,metadataError:null,...(bare?{noEdgeTable:true}:{})});
      }catch(e){rejected.push({offset:off,reason:e.message});}
    }
    for(let i=0;i<faces.length;i++){
      const f=faces[i];
      if(!f.noEdgeTable)try{f.boundaryCycles=boundaryCycles(f);}catch(e){f.boundaryError=e.message;warnings.push({offset:f.offset,message:e.message});}
      const end=faces[i+1]?.offset||r.b.length;
      try{
        // chainwheel (pre-2011): two arrays, 12-byte and 8-byte stride, sit between Block3 and the record.
        let at=f.geometryEnd;
        if(legacy&&!f.noEdgeTable)try{const a=r.arr(at,12,100),c=r.arr(a.end,8,8);f.extraArrays={vec3:a.header[3],pairs:c.header[3],offset:at};at=c.end;}catch(_){}
        r.bound(at,f.noEdgeTable?Math.min(132,end-at):132);
        const min=[60,68,76].map(k=>r.f64(at+k)),max=[36,44,52].map(k=>r.f64(at+k)),center=[12,20,28].map(k=>r.f64(at+k)),radius=r.f64(at+84);
        if(![...min,...max,...center,radius].every(Number.isFinite)||radius<0||min.some((x,k)=>x>max[k])||center.some((x,k)=>Math.abs(x-(min[k]+max[k])/2)>1e-12)||Math.abs(radius-Math.hypot(...max.map((x,k)=>x-center[k])))>1e-12)throw Error('Invalid stored bounds');
        f.bounds={min,max,center,radius,raw:r.b.slice(at,Math.min(at+132,end))};
      }catch(e){f.bounds=null;warnings.push({offset:f.geometryEnd,message:e.message});}
      if(legacy){const rec=f.extraArrays?f.extraArrays.offset+32:f.geometryEnd;f.metadataError='Legacy metadata grammar is not decoded';f.metadataRawRange=[Math.min(rec+132,end),end];f.legacyTail=r.b.slice(...f.metadataRawRange);continue;}
      try{
        const meta=metadata(r,f.geometryEnd,faces[i+1]?.offset||r.b.length);
        const labels=[...new Set(f.edgeAnnotations.map(e=>e.id).filter(x=>x!==0))].sort((a,b)=>a-b);
        const ids=[...new Set(meta.edgeRecords.map(e=>e.id))].sort((a,b)=>a-b);
        if(ids.length&&JSON.stringify(labels)!==JSON.stringify(ids))throw Error('Metadata edge labels disagree with Block1');
        if(meta.scalarArrays.some(a=>a.values.length!==f.vertexCount))throw Error('Optional scalar count mismatch');
        f.metadata=meta;
        if(meta.layout==='B'&&f.bounds)f.bounds.raw=r.b.slice(f.geometryEnd,Math.min(f.geometryEnd+140,end));
        if(!ids.length&&labels.length)warnings.push({offset:meta.offset,message:'Metadata edge table empty; Block1 edge IDs retained without correspondence validation'});
        if(meta.reserved.some(x=>x!==0)||meta.auxiliaryFlag!==1||meta.auxiliaryArrays.some(a=>a.header[3]!==0))
          warnings.push({offset:meta.offset,message:'Unvalidated metadata auxiliary values retained raw'});
      }catch(e){f.metadataError=e.message;warnings.push({offset:f.geometryEnd,message:e.message});}
    }
    return {faces,rejected,warnings,overlays,stats:{faces:faces.length,triangles:faces.reduce((s,f)=>s+f.triangleIndices.length/3,0),metadataFaces:faces.filter(f=>f.metadata).length}};
  }
  function boundaryCycles(f){
    // These are display-mesh boundary cycles, with arbitrary traversal direction.
    // Coincidence uses exact stored coordinates; no B-rep seam or outer/hole claims.
    const adj=new Map();
    function node(i){const k=[f.vertices[i*3],f.vertices[i*3+1],f.vertices[i*3+2]].join(',');if(!adj.has(k))adj.set(k,{vertex:i,edges:[]});return k;}
    for(const e of f.edgeAnnotations)if(e.id!==0){const a=node(e.vertices[0]),b=node(e.vertices[1]);adj.get(a).edges.push({to:b,id:e.id});adj.get(b).edges.push({to:a,id:e.id});}
    // A seam (an edge both of whose fins are on this face) or two loops touching at a vertex give
    // vertices with more than two neighbours. Walk those faces through their triangles instead.
    if([...adj.values()].some(n=>n.edges.length!==2)){
      try{return sectorCycles(f);}catch(e){throw Error('Ambiguous boundary graph; cycles not inferred');}
    }
    const seen=new Set(),cycles=[];
    for(const start of adj.keys())if(!seen.has(start)){
      let prev=null,cur=start;const vertices=[],edgeIds=[];
      do{if(seen.has(cur))throw Error('Boundary traversal intersects an existing cycle');seen.add(cur);
        const n=adj.get(cur),e=n.edges.find(e=>e.to!==prev);vertices.push(n.vertex);edgeIds.push(e.id);prev=cur;cur=e.to;
      }while(cur!==start);
      cycles.push({vertices,edgeIds});
    }
    return cycles;
  }
  // Boundary cycles traced through the triangle fans (EXP-115). Vertices are welded by exact
  // coordinates. Every boundary segment (nonzero Block1 id) is a cut, and each triangle that owns a
  // cut segment gives one half-edge. Around a vertex, triangles joined across uncut edges form a
  // sector, and a sector's two half-edge ends are consecutive along the loop. A seam is walked once
  // on each side, so a cycle can pass the same vertices twice.
  function sectorCycles(f){
    const key=i=>f.vertices[3*i]+','+f.vertices[3*i+1]+','+f.vertices[3*i+2];
    const rep=new Map(),K=i=>{const k=key(i);if(!rep.has(k))rep.set(k,i);return k;},pk=(a,b)=>a<b?a+'|'+b:b+'|'+a;
    const cut=new Map();
    for(const e of f.edgeAnnotations)if(e.id!==0){const a=K(e.vertices[0]),b=K(e.vertices[1]);if(a!==b&&!cut.has(pk(a,b)))cut.set(pk(a,b),e.id);}
    const tris=[],at=new Map();
    for(let t=0;t<f.triangleIndices.length;t+=3){const k=[0,1,2].map(j=>K(f.triangleIndices[t+j]));if(k[0]===k[1]||k[1]===k[2]||k[0]===k[2])continue;
      const ti=tris.length;tris.push(k);for(const x of k){if(!at.has(x))at.set(x,[]);at.get(x).push(ti);}}
    const parent=new Map(),find=x=>{while(parent.get(x)!==x){parent.set(x,parent.get(parent.get(x)));x=parent.get(x);}return x;};
    const corner=(t,k)=>{const c=t+'@'+k;if(!parent.has(c))parent.set(c,c);return c;},union=(a,b)=>{a=find(a);b=find(b);if(a!==b)parent.set(a,b);};
    for(const [k,ts] of at){
      for(const t of ts)corner(t,k);
      const byOther=new Map();
      for(const t of ts)for(const m of tris[t])if(m!==k&&!cut.has(pk(k,m))){if(!byOther.has(m))byOther.set(m,[]);byOther.get(m).push(t);}
      for(const list of byOther.values())for(let i=1;i<list.length;i++)union(corner(list[0],k),corner(list[i],k));
    }
    const half=[];
    for(const [p,id] of cut){const [a,b]=p.split('|');for(const t of at.get(a)||[])if(tris[t].includes(b))half.push({t,a,b,id});}
    const ends=new Map();
    half.forEach((h,hi)=>{for(const node of [h.a,h.b]){const s=find(corner(h.t,node));if(!ends.has(s))ends.set(s,[]);ends.get(s).push({hi,node});}});
    for(const e of ends.values())if(e.length!==2)throw Error('Ambiguous boundary sector');
    const next=(hi,node)=>{const e=ends.get(find(corner(half[hi].t,node)));return e[0].hi===hi&&e[0].node===node?e[1]:e[0];};
    const used=new Set(),cycles=[];
    for(let h0=0;h0<half.length;h0++)if(!used.has(h0)){
      const vertices=[],edgeIds=[];let hi=h0,from=half[h0].a;
      do{if(used.has(hi))throw Error('Boundary walk reused a half-edge');used.add(hi);const h=half[hi],to=from===h.a?h.b:h.a;
        vertices.push(rep.get(from));edgeIds.push(h.id);const n=next(hi,to);hi=n.hi;from=to;
      }while(hi!==h0);
      cycles.push({vertices,edgeIds});
    }
    return cycles;
  }
  function parseSLDPRT(input,inflateRaw,inflateZlib){
    const legacy=container.isOLE2(input),format=legacy?'legacy OLE2 DisplayLists':'modern DisplayLists';
    try{
      const b=input instanceof Uint8Array?input:new Uint8Array(input);
      if(b.length>ole.MAX_BYTES)throw Error('Input exceeds 128 MiB limit');
      const extracted=legacy?ole.displayLists(b,inflateZlib):{bytes:container.findDisplayLists(b,inflateRaw,inflateZlib)};
      if(!extracted.bytes)throw Error('No readable modern DisplayLists stream');
      const dl=extracted.bytes;if(dl.length>ole.MAX_BYTES)throw Error('DisplayLists exceeds 128 MiB limit');
      const result=extractDisplayLists(dl,legacy);
      if(legacy)result.warnings.push({message:'Legacy mesh geometry decoded; downstream surface/edge metadata remains uninterpreted'});
      // A part saved without display data still has a DisplayLists stream, holding only lights and
      // view settings; the tessellation classes (uoTempBodyTessData_c ...) are missing (EXP-084).
      const tess=legacy||container.findAll(dl,Uint8Array.from('uoTempBodyTessData_c',ch=>ch.charCodeAt(0))).length>0;
      return {format,displayListsLength:dl.length,stream:extracted.stream||'DisplayLists',errors:result.faces.length?[]:[tess?'No supported face records found':'DisplayLists holds no tessellation (saved without display data)'],partial:result.rejected.length>0,...result};
    }catch(e){return {format,faces:[],errors:[e.message],warnings:[],rejected:[]};}
  }
  return {parseSLDPRT,extractDisplayLists,boundaryCycles};
});
