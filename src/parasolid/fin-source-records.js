'use strict';
const {parse}=require('./xt');
const {auditFinTrims}=require('./fin-trims');
const {inspectFinDomain}=require('./fin-domains');

// The caller selects an ordinary frame. EXP-2486/2490 keep trim words and FIN points separate.
function auditFinSourceRecords(expanded){
  const edges=auditFinTrims(expanded);
  if(!edges.some(e=>e.state==='linked'))return edges;
  const p=parse(expanded,true),byId=new Map(p.nodes.map(n=>[n.index,n]));
  const spans=new Map(),data=new DataView(expanded.buffer,expanded.byteOffset,expanded.byteLength);
  for(const s of p.spans)if(s.node){
    const key=s.node+':'+s.label;
    spans.set(key,spans.has(key)?null:s);
  }
  function node(i,type){
    const n=byId.get(i);
    if(n?.type!==type)throw Error('missing typed source record '+i);
    return n;
  }
  function span(n,key,kind){
    const s=spans.get(n.index+':'+n.name+'.'+key);
    if(s?.kind!==kind||s.start<n.start||s.end>n.end||s.start>=s.end)
      throw Error('missing stored '+n.name+'.'+key+' at '+n.index);
    return s;
  }
  function readPtr(n,key){
    const s=span(n,key,'p'),w=s.end-s.start;
    if(w!==2&&w!==4)throw Error('pointer width at '+n.index);
    const a=data.getInt16(s.start),b=w===4?data.getInt16(s.start+2):0;
    if(w===2?a<=0:a>=0||b<=0)throw Error('pointer encoding at '+n.index);
    const v=w===2?a-1:b*32767-a-1;
    if(v!==n.values[key])throw Error('pointer word mismatch at '+n.index);
    return v;
  }
  function word(n,key,kind,width){
    const s=span(n,key,kind);
    if(s.end-s.start!==width)throw Error('field width at '+n.index+'.'+key);
    const rawHex=Array.from(expanded.subarray(s.start,s.end),b=>b.toString(16).padStart(2,'0')).join('');
    return {value:n.values[key],rawHex};
  }
  function vertexRef(i,body){
    if(i===0)return null;
    const v=node(i,18),point=node(readPtr(v,'point'),29);
    if(readPtr(v,'owner')!==body||readPtr(point,'owner')!==v.index)
      throw Error('vertex point not owned by the FIN BODY at '+i);
    return {vertex:i,point:point.index,xyz:word(point,'pvec','v',24)};
  }
  function saved(tr,peer,body){
    const t=node(tr.trim,133),f=node(tr.fin,17),q=node(peer.fin,17),uv=node(tr.parameterCurve,134);
    const uvSense=word(uv,'sense','c',1);
    if(!['+','-'].includes(uvSense.value))throw Error('unrecognized B_CURVE sense at '+uv.index);
    const own=readPtr(f,'vertex'),reciprocal=readPtr(q,'vertex');
    const literal={trimParameters:[word(t,'parm_1','f',8),word(t,'parm_2','f',8)],
      trimXYZ:[word(t,'point_1','v',24),word(t,'point_2','v',24)],
      senses:{fin:tr.finSense,trim:tr.trimSense,sp:tr.basisSense,uv:uvSense.value},
      vertexAddresses:{own,reciprocal}};
    if(!!own!==!!reciprocal||own&&own===reciprocal)
      return {...literal,state:'unsupported-vertex-binding'};
    try{
      return {...literal,state:own?'bounded':'vertexless',
        vertices:{own:vertexRef(own,body),reciprocal:vertexRef(reciprocal,body)}};
    }catch(e){return {...literal,state:'unsupported-vertex-binding',reason:e.message};}
  }
  return edges.map(e=>e.state!=='linked'?e:{...e,traces:e.traces.map((tr,i)=>{
    let source;
    try{source=saved(tr,e.traces[1-i],e.body);}
    catch(e){source={state:'unsupported-source-words',reason:e.message};}
    return {...tr,domain:inspectFinDomain(byId,tr),source};
  })});
}
module.exports={auditFinSourceRecords};
