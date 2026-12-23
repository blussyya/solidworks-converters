/* Parasolid partition streams inside a SLDPRT: section framing and body selection.
 *
 * Section frame (EXP-074; 242/242 sections, 70/70 Partition and 65/65 GhostPartition streams
 * chain exactly to their end):
 *
 *   u32le size | GUID 231dd571-da81-48a2-a858-98b21b89ef99 | chunks | 8 zero bytes
 *   chunk = u32le inflated | u32le compressed | zlib[compressed]
 *
 * The payload is the chunks' output joined. Most sections have one chunk (so size = compressed
 * + 32); a body over 1 MiB is a 1 MiB chunk followed by more, either 4 KiB ones or one remainder
 * (EXP-084: 1,142,601 bytes in 24 chunks, 1,863,177 bytes in 2).
 *
 * Config-N-Partition      = "(partition)" section, then a "(deltas)" section
 * Config-N-GhostPartition = one "(partition)" section
 * Config-0-FeatureBodies/LocalBodies (imported bodies) and Config-N-ResolvedFeatures carry the
 * same frame after a stream-specific prefix.
 *
 * Configuration: N is the one that was active when the file was saved. Header2 is a copy of that
 * configuration's Config-N-ModelHeader (after a rename only the document name differs), so N is the
 * ModelHeader closest to Header2 (EXP-084: Config-3 of 0-3, Config-7 of 1 and 7). Files without
 * ModelHeaders (before about SW2020) get the configuration whose face count and box match the saved
 * display (select.js, EXP-094 and EXP-098), else the lowest N.
 *
 * Bodies: the first section of Config-N-Partition, plus the bodies in
 * Config-N-FeatureBodies/LocalBodies (imported, one per section). Of all of them, the ones whose
 * BODY_IN_LIGHTWEIGHT_PERM attribute is 0 aren't part of the finished part: LocalBodies a later
 * feature used up, and sheets kept for reference. Those LocalBodies are left out, and partition
 * bodies are listed in `parsed.hidden` for the model builder to skip. 187 of 188 parts then match
 * their display face count. Last resort: the first section with faces in any other GUID-bearing
 * stream.
 *
 * Isomorphic: takes a Uint8Array (a Node Buffer is one) and loads in Node and as a plain browser
 * script (global SLDPRTPartition, after src/inflate.js, src/container/*.js and xt.js). Node
 * decompresses with zlib, the browser with src/inflate.js; pass {inflateRaw, inflate} as the
 * last argument to use another. Logic moved from the EXP-072 extractor and EXP-074 section walker.
 */
(function(root,factory){
  if(typeof module==='object'&&module.exports){
    const zlib=require('zlib'),MAX=128*1024*1024;
    module.exports=factory(require('../container/modern'),require('../container/ole'),require('./xt'),
      {inflateRaw:b=>zlib.inflateRawSync(b,{maxOutputLength:MAX}),inflate:b=>zlib.inflateSync(b,{maxOutputLength:MAX})},
      require('../container/blast'),()=>require('./select'),q=>require('../brep/analytic-solid').verifyAnalyticSolid(q));
  }else root.SLDPRTPartition=factory(root.SLDPRTModern,root.SLDPRTOLE,root.SLDPRTXT,root.SLDPRTInflate,root.SLDPRTBlast,()=>root.SLDPRTSelect);
})(typeof self!=='undefined'?self:this,function(modern,OLE,xt,defaultCodec,Blast,selector,certifyAnalytic){
'use strict';
const {parse}=xt;
const MAX=128*1024*1024;
const GUID=new Uint8Array([0x23,0x1d,0xd5,0x71,0xda,0x81,0x48,0xa2,0xa8,0x58,0x98,0xb2,0x1b,0x89,0xef,0x99]);
const GUID_HEX='231dd571da8148a2a85898b21b89ef99';
const nativeNames=Symbol('native source names');
const isGhost=name=>/(?:^|\/)(?:Config-\d+-)?GhostPartition$/i.test(name);
const u8=b=>b instanceof Uint8Array?b:new Uint8Array(b);
const u32=(b,at)=>(b[at]|b[at+1]<<8|b[at+2]<<16|b[at+3]<<24)>>>0;
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const latin1=b=>{let s='';for(let i=0;i<b.length;i+=8192)s+=String.fromCharCode.apply(null,b.subarray(i,Math.min(b.length,i+8192)));return s;};
/* first index of `pat` in b at or after `from`, or -1 */
function find(b,pat,from){
  for(let i=b.indexOf(pat[0],from||0);i>=0&&i+pat.length<=b.length;i=b.indexOf(pat[0],i+1)){
    let k=1;while(k<pat.length&&b[i+k]===pat[k])k++;if(k===pat.length)return i;}
  return -1;
}
const isGuid=(b,at)=>at>=0&&at+16<=b.length&&find(b.subarray(at,at+16),GUID,0)===0;

/* Every named stream as {name: Uint8Array}, for either container. */
function streams(raw,codec){
  raw=u8(raw);codec=codec||defaultCodec;
  if(modern.isOLE2(raw)){
    const o=OLE.read(raw),out={};
    for(const e of o.entries)try{out[e.name]=u8(o.stream(e));}catch(_){/* storage entries */}
    return out;
  }
  const s=modern.decompressOpenSX(raw,codec.inflateRaw,codec.inflate),out={};
  for(const k of Object.keys(s))out[k]=u8(s[k]);
  return out;
}

/* Preserve directory identity before loading selected native streams.
 * Compatibility streams() can scan headers and collapse duplicate names. */
function strictStreams(raw,codec){
  const ole=modern.isOLE2(raw)?OLE.read(raw):null;
  const entries=ole?ole.entries.filter(e=>e.type===2):modern.readDirectory(raw);
  if(!entries)throw Error('strict native source: no readable stream directory');
  const result=Object.create(null),seen=new Set();
  Object.defineProperty(result,nativeNames,{value:entries.map(e=>e.name)});
  for(const e of entries){
    if(!/^(?:Contents\/)?(?:CMgrHdr2|Header2|ModelStamps|Config-\d+-(?:Partition|ModelHeader|Body))$/i.test(e.name)&&
       !/(?:^|\/)LocalBodies$/i.test(e.name))continue;
    const name=e.name.toLowerCase();
    if(seen.has(name))throw Error('strict native source: duplicate stream '+e.name);
    seen.add(name);
    let value;
    Object.defineProperty(result,e.name,{enumerable:true,get(){
      if(value!==undefined)return value;
      if(e.size>MAX)throw Error('strict native source: stream exceeds the size limit');
      const b=ole?ole.stream(e):u8(codec.inflateRaw(raw.subarray(e.dataStart,e.dataStart+e.compSize)));
      if(b.length!==e.size||(!ole&&modern.crc32(b)!==e.crc))
        throw Error('strict native source: invalid stream '+e.name);
      value=b;return value;
    }});
  }
  return result;
}

/* The chunks of the section at `pos` (size already read), joined. Throws on a bad frame. */
function payload(b,pos,size,codec,options={}){
  const end=pos+4+size-8,parts=[];let p=pos+20,total=0;
  const allowLarge=!!options.allowLargeSections;
  if(end>b.length||end<p)throw Error('size');
  while(p<end){
    if(p+8>end)throw Error('chunk header');
    const inflated=u32(b,p),compressed=u32(b,p+4);
    if(!compressed||p+8+compressed>end)throw Error('chunk length');
    if(!allowLarge&&inflated>MAX-total)throw Error('section too large');
    let z;try{z=u8(codec.inflate(b.subarray(p+8,p+8+compressed)));}catch(_){throw Error('zlib');}
    if(z.length!==inflated)throw Error('inflated length');
    parts.push(z);total+=z.length;p+=8+compressed;
  }
  for(let i=end;i<end+8;i++)if(b[i]!==0)throw Error('tail not zero');
  if(parts.length===1)return parts[0];
  const out=new Uint8Array(total);let at=0;for(const z of parts){out.set(z,at);at+=z.length;}return out;
}

/* Walk a chain of sections starting at `pos`. Stops with `error` at the first frame that does not
 * validate; the sections read so far are returned. */
function sections(b,pos,codec,options={}){
  b=u8(b);codec=codec||defaultCodec;
  const out=[];
  while(pos<b.length){
    if(pos+28>b.length)return {out,error:`leftover ${b.length-pos}`};
    const size=u32(b,pos);
    if(!isGuid(b,pos+4))return {out,error:'guid'};
    let body;try{body=payload(b,pos,size,codec,options);}catch(e){return {out,error:e.message};}
    const head=latin1(body.subarray(0,64));
    const kind=(head.match(/TRANSMIT FILE(?: \((\w+)\))?/)||[])[1]||(/TRANSMIT FILE/.test(head)?'plain':'?');
    out.push({start:pos,kind,body,tail:hex(b.subarray(pos+4+size-8,pos+4+size))});
    pos+=4+size;
  }
  return {out,error:null};
}

/* Config-N-Partition stream names, configuration 0 first, then ascending. */
function partitionNames(names){
  const n=k=>+/Config-(\d+)-Partition$/.exec(k)[1];
  return names.filter(k=>/(?:^|\/)Config-\d+-Partition$/.test(k)).sort((a,b)=>n(a)-n(b));
}

/* Bytes shared at both ends, as a share of the longer one. */
function closeness(a,b){
  let p=0,q=0;const n=Math.min(a.length,b.length);
  while(p<n&&a[p]===b[p])p++;
  while(q<n-p&&a[a.length-1-q]===b[b.length-1-q])q++;
  return (p+q)/Math.max(a.length,b.length,1);
}

/* The partition of the configuration active at save time: the one whose ModelHeader is closest to
 * Header2, else the lowest N (readBody then asks the display, see byDisplay). */
function activePartition(s,candidates){
  const h=s.Header2;let best=null,score=0;
  if(h)for(const name of candidates){
    const m=s[name.replace(/Partition$/,'ModelHeader')];if(!m)continue;
    const c=closeness(u8(m),u8(h));if(c>score){score=c;best=name;}
  }
  return {name:best||candidates[0],by:best?'Header2':'lowest'};
}

/* The first payload of the saved configuration's partition, as the EXP-072 extractor reads it. */
function extractPrimary(raw,all,codec,options={}){
  raw=u8(raw);codec=codec||defaultCodec;
  const s=all||streams(raw,codec),candidates=partitionNames(Object.keys(s));
  if(!candidates.length)throw Error('No Config-N-Partition stream');
  const choose=selector&&selector()?.chooseNative;
  if(options.strictNative&&!choose)throw Error('strict native configuration: typed selector unavailable');
  const {name,by}=options.strictNative?choose(s,candidates):activePartition(s,candidates),stream=s[name];
  if(hex(stream.subarray(4,20))!==GUID_HEX)throw Error(name+' does not start with the section GUID');
  const size=u32(stream,0);
  return {name,stream,candidates,chosenBy:by,inner:payload(stream,0,size,codec,options),compressedBytes:size-32};
}

/* Summary of every partition-bearing stream: section kinds, chain status. For `sldprt info`. */
function survey(raw,all,codec,options={}){
  all=all||streams(raw,codec);const rows=[];
  for(const [k,b] of Object.entries(all)){
    const g=find(b,GUID,0);if(g<4)continue;
    if(/Partition$/.test(k)){const w=sections(b,g-4,codec,options);rows.push({stream:k,bytes:b.length,prefix:g-4,sections:w.out.map(x=>({offset:x.start,kind:x.kind,bytes:x.body.length})),chain:w.error?'broken: '+w.error:'complete'});}
    else{
      const found=[];
      for(let h=g;h>=4;h=find(b,GUID,h+1)){
        const w=sections(b.subarray(0,h-4+4+u32(b,h-4)),h-4,codec,options);
        if(w.error||w.out.length!==1)continue;
        found.push({offset:w.out[0].start,kind:w.out[0].kind,bytes:w.out[0].body.length});
      }
      rows.push({stream:k,bytes:b.length,prefix:g-4,sections:found,chain:'embedded'});
    }
  }
  return rows;
}

/* Pre-2011 files (EXP-077) have no Config-N-Partition. Their body is one of:
 *   Config-N-Body   u32le compressed length | PKWARE DCL implode   -> neutral binary "PS" transmit
 *                   (chainwheel: Parasolid 13, schema 13006 itself, no edit scripts)
 *   <config name>   u32le length | bare binary transmit, little-endian, starting "B"
 *                   (plate4: stream "Default", Parasolid 9, schema 9008)
 * A part with no solid (SW2000-s01: planes and origin only) has neither. */
function legacyBody(all){
  for(const [k,b] of Object.entries(all)){
    if(b.length<8||u32(b,0)!==b.length-4)continue;
    if(/^Config-\d+-Body$/.test(k)){const inner=u8(Blast.blast(b.subarray(4),{maxOutput:MAX}).data);if(latin1(inner.subarray(0,4))==='PS\0\0')return {name:k,inner,kind:'body (PKWARE implode)'};}
    else if(b[4]===66&&/^: TRANSMIT FILE/.test(latin1(b.subarray(9,24))))return {name:k,inner:b.subarray(4),kind:'body (bare binary)'};
  }
  return null;
}

/* The saved solid body, parsed. Returns {source, kind, parsed}; throws if no body exists. */
/* BODY index -> its BODY_IN_LIGHTWEIGHT_PERM value. SolidWorks sets it to 0 on a body that isn't
 * part of the finished part: an imported body a later feature used up, a surface body kept for
 * reference. 187 of 188 parts' display face counts agree (EXP-084). Bodies without it count as in. */
function inPart(q){
  const by=new Map(q.nodes.map(n=>[n.index,n])),out=new Map();
  const name=d=>{const n=by.get(d)&&by.get(by.get(d).values.identifier);if(!n)return '';const v=n.values.string;return Array.isArray(v)?v.join(''):v;};
  for(const a of q.nodes){
    if(a.type!==81||by.get(a.values.owner)?.type!==12||name(a.values.definition)!=='BODY_IN_LIGHTWEIGHT_PERM')continue;
    const v=(a.values.fields||[]).map(i=>by.get(i)).find(n=>n&&n.type===82);
    if(v)out.set(a.values.owner,v.values.values[0]);
  }
  return out;
}

/* Every section in a stream that has other data between its sections (LocalBodies). */
function embedded(b,codec,options){
  const out=[];
  for(let g=find(b,GUID,0);g>=4;g=find(b,GUID,g+1)){
    const end=g-4+4+u32(b,g-4);if(end>b.length)continue;
    const w=sections(b.subarray(0,end),g-4,codec,options);if(!w.error&&w.out.length===1)out.push(w.out[0]);
  }
  return out;
}

/* Several parse results as one: each later one's node indices and pointers moved past the
 * previous maximum. Pointer fields hold only node indices (0 = null), so they shift as a whole.
 * node_ids are moved the same way, because each section numbers its own from 1 and the model
 * builder keys faces and edges by them. */
function merge(parts){
  // section_node_id keeps the id each section wrote. The display mesh stores those, not the shifted
  // ones, so the join between display and B-rep faces needs them (EXP-104).
  const own=n=>typeof n.values.node_id==='number'?{...n,values:{...n.values,section_node_id:n.values.node_id,merge_section:0}}:n;
  const out={...parts[0],nodes:parts[0].nodes.map(own),unresolved:[...parts[0].unresolved],sections:parts.length};
  for(const [k,q] of parts.slice(1).entries()){
    const off=out.nodes.reduce((m,n)=>Math.max(m,n.index),0),sh=i=>i?i+off:i;
    const idOff=out.nodes.reduce((m,n)=>Math.max(m,typeof n.values.node_id==='number'?n.values.node_id:0,typeof n.values.highest_node_id==='number'?n.values.highest_node_id:0),0);
    for(const n of q.nodes){
      const values={...n.values};
      if(typeof values.node_id==='number'){values.section_node_id=values.node_id;values.merge_section=k+1;values.node_id+=idOff;}
      if(typeof values.highest_node_id==='number')values.highest_node_id+=idOff;
      for(const f of new Set(n.pointers.map(p=>p.field)))values[f]=Array.isArray(values[f])?values[f].map(sh):sh(values[f]);
      out.nodes.push({...n,index:n.index+off,values,pointers:n.pointers.map(p=>({...p,target:p.target+off}))});
    }
    out.unresolved.push(...q.unresolved.map(u=>({...u,from:u.from+off,target:u.target+off})));
  }
  return out;
}

/* One configuration's bodies as the converter exports them: the first section of its partition,
 * its in-part LocalBodies, and the BODY_IN_LIGHTWEIGHT_PERM = 0 bodies listed in `hidden`. */
function assemble(all,name,codec,options){
  const stream=all[name];
  if(hex(stream.subarray(4,20))!==GUID_HEX)throw Error(name+' does not start with the section GUID');
  let parsed=parse(payload(stream,0,u32(stream,0),codec,options),true,options),source=name,kind='partition';
  const local=all[name.replace(/^(?:Contents\/)?(Config-\d+)-Partition$/,'$1-FeatureBodies/LocalBodies')];
  if(!parsed.error){
    const hidden=[...inPart(parsed)].filter(([,v])=>v===0).map(([b])=>b);
    const bodies=local?embedded(local,codec,options).map(x=>parse(x.body,true,options)).filter(q=>!q.error&&q.nodes.some(n=>n.type===14)&&![...inPart(q).values()].includes(0)):[];
    if(bodies.length){parsed=merge([parsed,...bodies]);source=name+' + '+bodies.length+' LocalBodies';kind='partition + local';}
    if(hidden.length)parsed={...parsed,hidden};
  }
  return {parsed,source,kind};
}


function strictCheck(ok,why){if(!ok)throw Error('strict native archive: '+why);}
function complete(q){return !q.error&&q.terminated&&q.total===q.consumed;}

/* EXP2356 and EXP2500 store an empty WORLD and at most two WORLD replacements. */
function checkEmptyHistory(head,q,delta){
  const [world]=q.nodes,[decl]=q.edits,v=world?.values;
  strictCheck(complete(q)&&!q.header.littleEndian&&q.nodes.length===1&&q.edits.length===1&&
    world.name==='WORLD'&&world.index===1&&v.body===0&&!world.pointers.length&&
    decl.fields.some(f=>f.name==='body'&&f.kind==='p'&&f.count===1),
    'primary is not an empty WORLD');
  const r=new xt.Reader(delta,true),h=r.header(),word=()=>r.num('d'),node=()=>r.num('n'),ptr=()=>r.ptr();
  const need=ok=>strictCheck(ok,'unsupported or nonempty history stage');
  const eq=(a,b)=>need(a===b),stop=()=>{eq(node(),1);eq(node(),1);};
  eq(h.schema,q.header.schema);eq(h.littleEndian,false);
  eq(node(),3);eq(r.byte(),255);
  // The root token is 2 in these layouts, independent of WORLD.highest_id.
  const root=ptr();eq(root,2);
  const first=ptr(),rootWord=word();eq(rootWord,v.current_id);
  const layout=head.subarray(decl.start,decl.end),stages=new Map();
  let declared=false,replacements=0;
  while(delta.length-r.p>4){
    need(stages.size<3);eq(node(),4);
    if(!stages.size)eq(r.byte(),255);
    const id=ptr(),to=ptr(),prev=ptr();
    need(id>root&&!stages.has(id));
    if(!stages.size)eq(id,first);
    eq(ptr(),0);eq(ptr(),0); // No fork links.
    for(let i=0;i<3;i++)eq(word(),0);
    const serial=word();need(Number.isInteger(serial)&&serial>=0);
    eq(r.byte(),0);
    const stamp=word();need(Number.isInteger(stamp)&&stamp>=0);
    if(!to){eq(serial,0);eq(stamp,1);}
    else {
      if(!replacements)eq(stamp,v.current_id);
      need(++replacements<=2);
      stop();             // Empty insertion list.
      eq(node(),1);eq(word(),world.index); // Empty removal list.
      eq(node(),world.type);
      if(!declared){for(const byte of layout)eq(r.byte(),byte);declared=true;}
      eq(ptr(),world.index);
      for(const f of decl.fields){
        eq(f.count,1);
        const value=r.value(f.kind);
        if(f.kind==='p'){eq(value,0);eq(r.byte(),1);}
        else if(!['alive','highest_id','current_id'].includes(f.name))eq(value,v[f.name]);
      }
      stop();
    }
    stages.set(id,{to,prev});
  }
  stop();eq(r.p,delta.length);
  need(replacements>=1&&stages.size===replacements+1);
  // Keep the EXP2356 single-stage check as written; the two-stage layout differs.
  if(replacements===1)eq(root,v.highest_id);
  else {eq(first,root+1);eq(v.current_id,v.highest_id);eq(rootWord,v.highest_id);}
  let id=first,prev=0;
  const seen=new Set();
  while(id){
    const stage=stages.get(id);
    need(stage&&!seen.has(id)&&stage.prev===prev);
    seen.add(id);prev=id;id=stage.to;
  }
  eq(seen.size,stages.size);
  return replacements;
}

function localFrame(b,codec,options){
  // One named FeatureBodies entry, with a bounded frame and no second entry.
  strictCheck(b.length>=35&&u32(b,0)===1&&b[4]===255&&b[5]===254&&b[6]===255&&b[7]>0&&b[7]<255,'expected one named LocalBodies entry');
  const nameEnd=8+2*b[7],p=nameEnd+18;
  strictCheck(p+28<=b.length&&b[nameEnd+7]===0&&u32(b,nameEnd+4)===1&&
    u32(b,nameEnd+13)===b.length-p+1&&b[p-1]===0&&isGuid(b,p+4),'LocalBodies wrapper has unsupported lengths or flags');
  const f=sections(b,p,codec,options);
  strictCheck(!f.error&&f.out.length===1&&f.out[0].kind==='plain','LocalBodies does not contain one complete plain frame');
  return {...f.out[0],exclusion:u32(b,p-10),reserved:b[p-6]};
}
function ownAttribute(q,by,body,name,typed=false){
  const values=[];
  for(const n of q.nodes){
    if(n.name!=='ATTRIBUTE'||n.values.owner!==body.index)continue;
    const d=by.get(n.values.definition),label=by.get(d?.values.identifier)?.values.string;
    if(d?.name!=='ATTRIB_DEF'||label!==name)continue;
    const fields=n.values.fields.map(i=>by.get(i)).filter(x=>x?.name==='INT_VALUES');
    strictCheck(fields.length===1&&fields[0].values.values.length===1,'invalid BODY '+name);
    if(typed){
      const span=q.spans.find(s=>s.node===fields[0].index&&s.label==='INT_VALUES.values');
      strictCheck(span?.kind==='d'&&span.end-span.start===4,'invalid signed int32 BODY '+name);
    }
    values.push(fields[0].values.values[0]);
  }
  strictCheck(values.length===1,'expected one BODY '+name);
  return values[0];
}

function archiveRoot(q){
  strictCheck(complete(q)&&!q.header.littleEndian,'incomplete frame');
  const ids=new Map(q.nodes.map(n=>[n.index,n]));
  strictCheck(q.unresolved.every(u=>{
    const n=ids.get(u.from)?.name;
    return n==='ATTRIB_DEF'&&u.field==='next'||n==='BODY'&&['next','previous'].includes(u.field);
  }),'unresolved geometry or ownership pointer');
  const of=name=>q.nodes.filter(n=>n.name===name);
  const [B,...more]=of('BODY');
  strictCheck(B?.values.body_type===1&&!more.length&&!of('WORLD').length&&
    !B.values.owner&&!B.values.child&&!B.values.ref_instance&&!B.values.surface&&!B.values.curve&&!B.values.point&&
    ![B.values.next,B.values.previous].some(i=>i&&ids.has(i)),'expected one owned solid BODY');
  return {B,ids,of};
}
function archiveMembers(q,ids,B,typed){
  const member=ownAttribute(q,ids,B,'BODY_IN_LIGHTWEIGHT_PERM',typed);
  const atom=ownAttribute(q,ids,B,'ATOM_ID_2001',typed);
  strictCheck(member===1&&Number.isSafeInteger(atom)&&atom>0,'missing BODY membership or atom identity');
  return {member,atom};
}


/* EXP2356/2372 prove the rectangular planar case. In particular, a closed graph
 * does not establish incidence, and a BODY resolution is not a local tolerance. */
function rectangularArchive(q){
  const types=new Set(('BODY REGION SHELL FACE LOOP FIN EDGE VERTEX PLANE LINE POINT '+
    'ATTRIBUTE ATTRIB_DEF ATT_DEF_ID INT_VALUES REAL_VALUES CHAR_VALUES UNICODE_VALUES LIST POINTER_LIS_BLOCK').split(' '));
  strictCheck(q.nodes.every(n=>types.has(n.name)),'unsupported records in the rectangular archive');
  const {B,ids,of}=archiveRoot(q),{member,atom}=archiveMembers(q,ids,B);
  const same=(a,b)=>a.length===b.length&&new Set(a).size===a.length&&a.every(x=>b.includes(x));
  const get=(id,name)=>{const n=ids.get(id);strictCheck(n?.name===name,'expected '+name+' '+id);return n;};
  const list=(id,name,next='next',prev=null)=>{
    const seen=new Set();let prior=0;
    while(id){const n=get(id,name);strictCheck(!seen.has(id)&&(!prev||n.values[prev]===prior),'invalid '+name+' list');seen.add(id);prior=id;id=n.values[next];}
    return [...seen];
  };
  const all=(name,seen)=>strictCheck(same(seen,of(name).map(x=>x.index)),'unowned '+name+' records');
  const rv=list(B.values.region,'REGION','next','previous');all('REGION',rv);
  strictCheck(rv.length===2&&same(rv.map(k=>ids.get(k).values.type),['S','V']),'expected solid and void regions');
  const sh=[],both={};
  for(const r of rv){
    const region=get(r,'REGION').values,which=list(region.shell,'SHELL');
    strictCheck(region.body===B.index&&which.length===1,'invalid region owner or shell count');
    for(const s of which){
      const shell=get(s,'SHELL').values;sh.push(s);
      strictCheck(shell.region===r&&(!shell.body||shell.body===B.index)&&
        !shell.edge&&!shell.vertex,'invalid shell owner or free geometry');
      for(const [tag,next,prev,role] of [['face','next','previous','shell'],['front_face','next_front','previous_front','front_shell']]){
        const faces=list(shell[tag],'FACE',next,prev);
        if(faces.length){
          strictCheck(!both[tag]&&faces.every(f=>ids.get(f).values[role]===s),'invalid shell face roster');
          both[tag]={s,faces,region:region.type};
        }
      }
    }
  }
  all('SHELL',sh);
  strictCheck(both.face?.s===B.values.shell&&both.face.region==='S'&&both.front_face?.region==='V'&&both.face.s!==both.front_face.s,'invalid BODY shell');
  const faces=both.face.faces;
  all('FACE',faces);all('FACE',both.front_face.faces);
  strictCheck(faces.length===6,'expected six rectangular faces');
  const edges=list(B.values.edge,'EDGE','next','previous'),verts=list(B.values.vertex,'VERTEX','next','previous');
  all('EDGE',edges);all('VERTEX',verts);
  strictCheck(edges.length===12&&verts.length===8,'expected a rectangular edge and vertex roster');
  const pointIds=[],points=new Map();
  for(const v of verts){
    const a=get(v,'VERTEX').values,p=get(a.point,'POINT').values;
    strictCheck(a.owner===B.index&&a.tolerance===null&&p.owner===v&&p.pvec.every(Number.isFinite),'invalid vertex or point owner');
    pointIds.push(a.point);points.set(v,p.pvec);
  }
  all('POINT',pointIds);
  const axes=[0,1,2].map(i=>[...new Set([...points.values()].map(p=>p[i]))].sort((a,b)=>a-b));
  strictCheck(axes.every(a=>a.length===2)&&new Set([...points.values()].map(p=>p.join(','))).size===8,'vertices do not form a rectangular box');
  const unitAxis=d=>Array.isArray(d)&&d.length===3&&d.filter(x=>Math.abs(x)===1).length===1&&d.filter(x=>x===0).length===2?d.findIndex(x=>x!==0):-1;
  const fins=[],loops=[],planes=[],sides=new Set(),lines=new Map(),use=new Map();
  const sense=x=>x==='+'?1:x==='-'?-1:0;
  for(const f of faces){
    const a=get(f,'FACE').values,s=get(a.surface,'PLANE').values,l=get(a.loop,'LOOP').values;
    const axis=unitAxis(s.normal),x=unitAxis(s.x_axis),side=axis<0?-1:axes[axis].indexOf(s.pvec[axis]);
    strictCheck(a.tolerance===null&&s.owner===f&&!s.geometric_owner&&
      axis>=0&&x>=0&&axis!==x&&side>=0&&sense(a.sense)*sense(s.sense)*s.normal[axis]===2*side-1,'invalid or nonrectangular face carrier');
    strictCheck(l.face===f&&!l.next&&l.fin,'invalid single face loop');
    planes.push(a.surface);loops.push(a.loop);sides.add(axis+','+side);
    let id=l.fin;const cycle=[],used=new Set();
    do {
      const j=get(id,'FIN').values,g=get(j.other,'FIN').values,e=get(j.edge,'EDGE').values,c=get(e.curve,'LINE').values;
      const A=points.get(g.vertex),D=points.get(j.vertex),d=unitAxis(c.direction),sign=sense(j.sense);
      strictCheck(fins.length<24&&j.loop===a.loop&&g.other===id&&g.edge===j.edge&&sign&&sense(g.sense)===-sign&&
        !j.curve&&!g.curve&&e.owner===B.index&&e.tolerance===null&&c.owner===j.edge&&!c.geometric_owner&&
        e.fin===(sign===1?id:j.other)&&get(j.forward,'FIN').values.backward===id&&
        get(get(j.forward,'FIN').values.other,'FIN').values.vertex===j.vertex,'invalid reciprocal FIN or carrier');
      strictCheck(A&&D&&d>=0&&d!==axis&&A[axis]===s.pvec[axis]&&D[axis]===s.pvec[axis]&&
        Math.sign(D[d]-A[d])===c.direction[d]*sense(c.sense)*sign&&
        A.every((z,i)=>i===d||z===D[i]&&z===c.pvec[i])&&c.pvec.every(Number.isFinite),'LINE does not contain its own FIN interval');
      cycle.push(A);used.add(g.vertex);fins.push(id);lines.set(j.edge,e.curve);
      use.set(j.edge,(use.get(j.edge)||0)+1);id=j.forward;
    }while(id!==l.fin);
    const u=(axis+1)%3,v=(axis+2)%3;
    // Integer grid orientation avoids choosing a distance or planarity tolerance.
    const uv=cycle.map(p=>[axes[u].indexOf(p[u]),axes[v].indexOf(p[v])]);
    const area=uv.reduce((sum,[x,y],i)=>{const [a,b]=uv[(i+1)%uv.length];return sum+x*b-y*a;},0);
    strictCheck(used.size===4&&cycle.length===4&&area===2*(2*side-1),'invalid rectangle order');
  }
  all('LOOP',loops);all('FIN',fins);
  for(const [slot,name] of [['surface','PLANE'],['curve','LINE'],['point','POINT']])
    all(name,list(B.values['boundary_'+slot],name,'next','previous'));
  all('PLANE',planes);all('LINE',[...lines.values()]);
  strictCheck(sides.size===6&&edges.every(e=>use.get(e)===2),'incomplete rectangular boundary');
  for(const v of verts){
    let id=ids.get(v).values.fin;
    const owned=fins.filter(f=>ids.get(f).values.vertex===v),seen=[];
    while(id&&!seen.includes(id)){
      const j=get(id,'FIN').values;strictCheck(j.vertex===v,'invalid vertex ring');seen.push(id);id=j.next_at_vx;
    }
    strictCheck(same(owned,seen)&&(!id||id===ids.get(v).values.fin),'incomplete vertex ring');
  }
  return {body:B.index,atom,member,faces:faces.length};
}

/* EXP2500: two annular caps, two cylinders and their four complete rims. */
function tubeArchive(q,exclusion,reserved){
  strictCheck(exclusion===0,'named LocalBodies entry is excluded');
  strictCheck(reserved===0,'unsupported tube LocalBodies wrapper byte');
  const {B,ids,of}=archiveRoot(q),{member,atom}=archiveMembers(q,ids,B,true);
  const roster=new Map([[12,1],[13,2],[14,4],[15,8],[16,4],[17,8],[19,2],[31,4],[50,2],[51,2]]);
  const metadata=new Set([70,74,79,80,81,82,83,84,98]);
  const counts=new Map();
  for(const n of q.nodes){
    strictCheck(roster.has(n.type)||metadata.has(n.type),'unsupported records in the tube archive');
    counts.set(n.type,(counts.get(n.type)||0)+1);
  }
  strictCheck([...roster].every(([t,count])=>counts.get(t)===count),'incomplete tube roster');
  for(const k of ['mesh','polyline','lattice','boundary_mesh','boundary_polyline','boundary_lattice','boundary_point','vertex',
    'previous','key','index_map','node_id_index_map','schema_embedding_map','mesh_offset_data'])
    strictCheck(B.values[k]===0,'unexpected tube BODY '+k);
  strictCheck(of('SHELL').every(n=>n.values.edge===0&&n.values.vertex===0),'free geometry in tube shell');
  strictCheck(of('REGION').every(n=>n.values.frame===0&&n.values.owner===0),'unexpected tube REGION frame or owner');
  strictCheck(of('FIN').every(n=>n.values.vertex===0&&n.values.next_at_vx===0),'unexpected tube FIN vertex link');
  strictCheck(of('EDGE').every(n=>n.values.next_on_curve===0&&n.values.previous_on_curve===0),'unexpected tube EDGE curve link');
  for(const [key,uses,types,want] of [['surface','FACE',[50,51],4],['curve','EDGE',[31],4]]){
    let id=B.values['boundary_'+key],prev=0;
    const seen=new Set();
    while(id){
      const n=ids.get(id),v=n?.values,owner=ids.get(v?.owner);
      strictCheck(!seen.has(id)&&types.includes(n?.type)&&v.previous===prev&&v.geometric_owner===0&&
        owner?.name===uses&&owner.values[key]===id,'invalid tube '+key+' ownership');
      seen.add(id);prev=id;id=v.next;
    }
    strictCheck(seen.size===want,'incomplete tube '+key+' roster');
  }
  strictCheck(certifyAnalytic&&certifyAnalytic(q).kind==='tube','expected a certified tube');
  return {body:B.index,atom,member,faces:of('FACE').length};
}

/* EXP2464/2473: count and bound each named entry before reading its
 * exclusion flag. A continuation or a missing member is not an exclusion. */
function excludedLocalBodies(b,codec,options){
  const need=(ok,why)=>strictCheck(ok,'ordinary BODY and LocalBodies both present: '+why);
  const count=u32(b,0),rows=[];
  need(count>0&&count<=Math.floor((b.length-4)/44),'invalid named entry count');
  let at=4;
  for(let ordinal=0;ordinal<count;ordinal++){
    need(at+4<=b.length&&b[at]===255&&b[at+1]===254&&b[at+2]===255&&
      b[at+3]>0&&b[at+3]<255,'unsupported LocalBodies entry name');
    const endName=at+4+2*b[at+3],frames=[];
    for(const width of [10,18]){
      const p=endName+width,w=p-10;
      if(p+28>b.length||b[w+4]||b[w+9]||!isGuid(b,p+4))continue;
      const size=u32(b,p)+4;
      if(size<36||size>b.length-p||u32(b,w+5)!==size+1)continue;
      if(width===18&&u32(b,endName+4)!==1)continue;
      frames.push({start:p,end:p+size,flag:u32(b,w)});
    }
    need(frames.length===1,'unbounded or ambiguous LocalBodies frame');
    const {start,end,flag}=frames[0],f=sections(b.subarray(0,end),start,codec,options);
    need(!f.error&&f.out.length===1&&f.out[0].kind==='plain','invalid named frame');
    const raw=f.out[0].body,q=parse(raw,true,options);
    need(complete(q),'incomplete archive transmit');
    const by=new Map(q.nodes.map(n=>[n.index,n])),bodies=q.nodes.filter(n=>n.name==='BODY');
    need(bodies.length===1&&!q.nodes.some(n=>n.name==='WORLD'),'expected one archived BODY');
    const body=bodies[0],faces=q.nodes.filter(n=>n.name==='FACE');
    need(!body.values.owner&&!body.values.child&&!body.values.ref_instance&&faces.length>0&&
      ![body.values.next,body.values.previous].some(i=>i&&by.has(i)),'invalid archived BODY root');
    need(q.unresolved.every(u=>{
      const n=by.get(u.from);
      return n?.name==='ATTRIB_DEF'&&u.field==='next'||n===body&&['next','previous'].includes(u.field);
    }),'unresolved archive geometry or ownership');
    const chain=(i,name,next,prev,visit)=>{
      const seen=new Set();let prior=0;
      while(i){
        const n=by.get(i);
        need(!seen.has(i)&&n?.name===name&&(!prev||n.values[prev]===prior),'invalid archive '+name+' ownership chain');
        seen.add(i);visit(n);prior=i;i=n.values[next];
      }
      return seen;
    };
    const shells=new Set(),back=new Set(),front=new Set();
    const regions=chain(body.values.region,'REGION','next','previous',r=>{
      need(r.values.body===body.index,'foreign archive REGION owner');
      chain(r.values.shell,'SHELL','next',null,s=>{
        need(!shells.has(s.index)&&s.values.region===r.index&&
          (s.values.body===0||s.values.body===body.index),'foreign archive SHELL owner');
        shells.add(s.index);
        for(const [head,next,prev,side,seen] of [
          ['face','next','previous','shell',back],
          ['front_face','next_front','previous_front','front_shell',front]]){
          chain(s.values[head],'FACE',next,prev,n=>{
            need(!seen.has(n.index)&&n.values[side]===s.index,'foreign archive FACE ownership');
            seen.add(n.index);
          });
        }
      });
    });
    need(shells.has(body.values.shell)&&back.size===faces.length&&front.size===faces.length&&
      q.nodes.every(n=>(n.name!=='SHELL'||shells.has(n.index))&&(n.name!=='REGION'||regions.has(n.index))),
      'incomplete archive region or FACE ownership');
    const marks=q.nodes.filter(n=>{
      const d=by.get(n.values.definition),id=by.get(d?.values.identifier);
      return n.name==='ATTRIBUTE'&&n.values.owner===body.index&&d?.name==='ATTRIB_DEF'&&
        id?.name==='ATT_DEF_ID'&&id.values.string==='BODY_IN_LIGHTWEIGHT_PERM';
    });
    need(marks.length===1,'missing or repeated archive membership');
    const ints=marks[0].values.fields.map(i=>by.get(i)).filter(n=>n?.name==='INT_VALUES'),v=ints[0];
    const span=q.spans.find(s=>s.node===v?.index&&s.label==='INT_VALUES.values');
    need(ints.length===1&&v.values.values.length===1&&span?.kind==='d'&&span.end-span.start===4,
      'archive membership is not one signed int32');
    const member=new DataView(raw.buffer,raw.byteOffset,raw.byteLength)
      .getInt32(span.start,q.header.littleEndian);
    need(member===0&&v.values.values[0]===member&&flag===1,'archive BODY is not an explicit nonmember');
    rows.push({section:ordinal,offset:start,body:body.index,member});
    at=end;
  }
  need(at===b.length,'unconsumed LocalBodies bytes');
  return rows;
}

function assembleStrict(all,name,codec,options){
  const stream=all[name],w=sections(stream,0,codec,options);
  strictCheck(!w.error&&w.out[0]?.kind==='partition'&&w.out.filter(r=>r.kind==='partition').length===1,'invalid ordinary partition chain');
  const [head,...history]=w.out,parsed=parse(head.body,true,options);
  strictCheck(complete(parsed),'incomplete ordinary transmit');
  const cfg=/^(?:Contents\/)?(Config-\d+)-Partition$/.exec(name)[1];
  const localName=cfg+'-FeatureBodies/LocalBodies',local=all[localName];
  const competitors=Object.keys(all).filter(k=>k!==localName&&(
    /(?:^|\/)LocalBodies$/i.test(k)&&(!/Config-\d+-FeatureBodies\//i.test(k)||k.toLowerCase().includes(cfg.toLowerCase()+'-featurebodies/'))||
    new RegExp('(?:^|/)'+cfg+'-Body$','i').test(k)));
  strictCheck(!competitors.length,'competing local BODY source');
  if(parsed.nodes.some(n=>n.name==='BODY'||n.name==='FACE')){
    const body=parsed.nodes.filter(n=>n.name==='BODY');
    strictCheck(body.length===1&&body[0].values.body_type===1&&parsed.nodes.some(n=>n.name==='FACE'),'expected one ordinary solid BODY');
    strictCheck(!parsed.unresolved.length,'unresolved ordinary pointer');
    const member=ownAttribute(parsed,new Map(parsed.nodes.map(n=>[n.index,n])),body[0],'BODY_IN_LIGHTWEIGHT_PERM');
    strictCheck(member===1,'ordinary BODY is not an active member');
    const excludedLocalFrames=local?excludedLocalBodies(local,codec,options):null;
    return {parsed,source:name,kind:'partition',sourceProof:{body:body[0].index,member,section:0,...(excludedLocalFrames?{excludedLocalFrames}:{})}};
  }
  strictCheck(local&&history.length===1&&history[0].kind==='deltas','no checked same-configuration archive route');
  const checkedEmptyHistoryStages=checkEmptyHistory(head.body,parsed,history[0].body);
  if(checkedEmptyHistoryStages===2){
    const names=all[nativeNames]||Object.keys(all);
    strictCheck(!names.some(isGhost),'competing GhostPartition name');
    strictCheck(names.filter(k=>/(?:^|\/)Config-\d+-Partition$/i.test(k)).length===1&&
      names.filter(k=>/(?:^|\/)LocalBodies$/i.test(k)).length===1&&
      !names.some(k=>/(?:^|\/)Config-\d+-Body$/i.test(k)),'competing tube native source scope');
  }
  const frame=localFrame(local,codec,options),body=parse(frame.body,true,options);
  strictCheck(body.header?.schema===parsed.header.schema,'archive schema differs from ordinary schema');
  const proof=checkedEmptyHistoryStages===1?rectangularArchive(body):tubeArchive(body,frame.exclusion,frame.reserved);
  return {parsed:body,source:localName,kind:'archive local',sourceProof:{...proof,section:0,offset:frame.start,
    emptyPrimary:name,checkedEmptyHistoryStages,unresolvedNonGeometryPointers:body.unresolved.length}};
}

/* Without ModelHeaders the lowest ID was the only rule, and it is wrong in 118a3cb0 (56 mm) and
 * 289756ce (0.1 mm). The display picks instead when exactly one geometry fits it (select.js). */
function byDisplay(raw,all,primary,codec,options){
  const S=selector&&selector();
  if(!S||primary.chosenBy!=='lowest'||primary.candidates.length<2)return null;
  const built=primary.candidates.map(name=>{try{return {name,...assemble(all,name,codec,options)};}catch(e){return {name,parsed:{error:e.message}};}});
  let r;try{r=S.choose(raw,built,codec.inflateRaw,codec.inflate,all);}catch(e){return null;}
  if(!r.name)return null;
  return {...built.find(b=>b.name===r.name),matches:r.matches,tieBreak:r.tieBreak};
}

function readBody(raw,options={},codec){
  raw=u8(raw);codec=codec||options.codec||defaultCodec;
  const all=options.strictNative?strictStreams(raw,codec):streams(raw,codec);
  if(modern.isOLE2(raw)&&!partitionNames(Object.keys(all)).length){
    if(options.strictNative)throw Error('strict native configuration: unnumbered legacy source');
    const l=legacyBody(all);
    if(!l)throw Error('No Parasolid body: no Config-N-Partition, Config-N-Body or transmit stream (a part with no solid has none)');
    return {source:l.name,kind:l.kind,parsed:parse(l.inner,true,options)};
  }
  const primary=extractPrimary(raw,all,codec,options);
  if(options.strictNative){
    const r=assembleStrict(all,primary.name,codec,options);
    return {...r,partitions:primary.candidates,configuration:{name:primary.name,by:primary.chosenBy}};
  }
  const picked=byDisplay(raw,all,primary,codec,options);
  const configuration=picked?{name:picked.name,by:'display',matches:picked.matches,...(picked.tieBreak?{tieBreak:picked.tieBreak}:{})}:{name:primary.name,by:primary.chosenBy};
  let {parsed,source,kind}=picked||assemble(all,primary.name,codec,options);
  if(!parsed.error&&!parsed.nodes.some(n=>n.type===14)){
    const start=source;
    for(const [k,b] of Object.entries(all)){
      const g=find(b,GUID,0);if(g<4||/Partition$/.test(k))continue;
      for(const x of sections(b,g-4,codec,options).out){
        const q=parse(x.body,true,options);
        if(!q.error&&q.nodes.some(n=>n.type===14)){parsed=q;source=k;kind=x.kind;break;}
      }
      if(source!==start)break;
    }
  }
  return {source,kind,parsed,partitions:primary.candidates,configuration};
}

return {GUID,streams,sections,extractPrimary,survey,legacyBody,assemble,assembleStrict,readBody,merge};
});
