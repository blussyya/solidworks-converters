'use strict';
const {parse}=require('./xt');

const surfaceTypes=new Set([50,51,52,53,54,56,59,60,67,68,124]);
const chartFields=[['pvec','v',24],['axis','v',24],['x_axis','v',24],['radius','f',8],['sense','c',1]];

// EXP-2444/2450. Report two source traces; do not choose, unite or evaluate them.
function auditFinTrims(expanded){
  if(!(expanded instanceof Uint8Array))throw TypeError('expected expanded binary XT bytes');
  const p=parse(expanded,true);
  if(p.error||!p.terminated||p.total!==p.consumed||p.header.version!==13006||p.header.littleEndian)
    throw Error('FIN trace audit requires one complete big-endian XT 13006 frame');
  const edges=p.nodes.filter(n=>n.type===16&&n.values.curve===0);
  if(!edges.length)return [];
  const byId=new Map(p.nodes.map(n=>[n.index,n])),fields=new Map(),edgeUses=new Map();
  for(const s of p.spans){
    if(!s.node)continue;
    let m=fields.get(s.node);
    if(!m)fields.set(s.node,m=new Map());
    m.set(s.label.slice(s.label.indexOf('.')+1),s);
  }
  for(const n of p.nodes){
    if(n.type===17)edgeUses.set(n.values.edge,(edgeUses.get(n.values.edge)||0)+1);
  }
  const view=new DataView(expanded.buffer,expanded.byteOffset,expanded.byteLength);
  const fail=(message)=>{throw Error(message);};
  function field(n,key,kind){
    const s=fields.get(n.index)?.get(key);
    if(s?.kind!==kind||s.start<n.start||s.end>n.end||s.start>=s.end)
      fail('missing stored '+n.name+'.'+key+' at '+n.index);
    return s;
  }
  function ptr(n,key){
    const s=field(n,key,'p'),width=s.end-s.start;
    if(width!==2&&width!==4)fail('not a scalar pointer '+n.name+'.'+key);
    const a=view.getInt16(s.start),b=width===4?view.getInt16(s.start+2):0;
    if(width===2?a<=0:a>=0||b<=0)fail('invalid encoded pointer '+n.name+'.'+key);
    const i=width===2?a-1:b*32767-a-1;
    if(i!==n.values[key])fail('pointer disagrees with parser at '+n.index);
    return i;
  }
  function follow(n,key,type){
    const i=ptr(n,key),t=byId.get(i);
    if(!t||(type&&t.type!==type))fail('unresolved or wrong type for '+n.name+'.'+key+' at '+n.index);
    return t;
  }
  function sense(n){
    const s=field(n,'sense','c'),w=n.values.sense;
    if(s.end-s.start!==1||(w!=='+'&&w!=='-')||expanded[s.start]!==w.charCodeAt(0))
      fail('invalid stored sense at '+n.index);
    return w;
  }
  function bodyOf(face){
    const owners=['shell','front_shell'].map(k=>{
      const shell=follow(face,k,13),region=follow(shell,'region',19),body=follow(region,'body',12);
      const word=ptr(shell,'body');
      if(word!==0&&word!==body.index)fail('SHELL body and REGION body disagree at '+shell.index);
      return body.index;
    });
    if(owners[0]!==owners[1])fail('FACE shell routes disagree at '+face.index);
    return owners[0];
  }
  function checkFaceUse(fin,loop,face){
    const seen=new Set();
    for(let i=ptr(face,'loop');i;){
      const a=byId.get(i);
      if(a?.type!==15||seen.has(i)||ptr(a,'face')!==face.index)fail('invalid FACE loop list at '+face.index);
      seen.add(i);i=ptr(a,'next');
    }
    if(!seen.has(loop.index))fail('FIN loop is absent from its FACE at '+fin.index);
    seen.clear();
    const first=ptr(loop,'fin');
    let f=byId.get(first);
    do{
      if(f?.type!==17||seen.has(f.index)||ptr(f,'loop')!==loop.index)fail('invalid LOOP FIN ring at '+loop.index);
      seen.add(f.index);
      const next=follow(f,'forward',17);
      if(ptr(next,'backward')!==f.index)fail('nonreciprocal LOOP FIN at '+f.index);
      f=next;
    }while(f.index!==first);
    if(!seen.has(fin.index))fail('edge FIN is absent from its loop at '+fin.index);
  }
  function chart(c){
    const keys=[...fields.get(c.index)].filter(([key,s])=>s.kind!=='p'&&key!=='node_id').map(([key])=>key);
    if(keys.length!==chartFields.length||!chartFields.every(([key])=>keys.includes(key)))
      fail('unverified CYLINDER chart fields at '+c.index);
    sense(c);
    return chartFields.map(([key,kind,width])=>{
      const s=field(c,key,kind);
      if(s.end-s.start!==width)fail('unexpected CYLINDER field width at '+c.index);
      if(kind!=='c'){
        for(let b=s.start;b<s.end;b+=8)if(!Number.isFinite(view.getFloat64(b)))
          fail('nonfinite CYLINDER chart word at '+c.index);
        const a=c.values[key];
        if(!(Array.isArray(a)?a.every(Number.isFinite):Number.isFinite(a)))
          fail('null CYLINDER chart word at '+c.index);
      }
      return expanded.subarray(s.start,s.end);
    });
  }
  function trace(fin,body){
    const trim=follow(fin,'curve',133),basis=follow(trim,'basis_curve',137);
    if(ptr(trim,'owner')!==fin.index)fail('TRIMMED_CURVE does not belong to FIN '+fin.index);
    const parameterCurve=follow(basis,'b_curve',134),loop=follow(fin,'loop',15),face=follow(loop,'face',14);
    checkFaceUse(fin,loop,face);
    if(bodyOf(face)!==body)fail('FIN face and EDGE have different BODY routes at '+fin.index);
    const attached=follow(face,'surface'),host=follow(basis,'surface');
    if(!surfaceTypes.has(attached.type)||!surfaceTypes.has(host.type))fail('unrecognized surface carrier at '+fin.index);
    const originalCurve=ptr(basis,'original');
    if(originalCurve&&!byId.has(originalCurve))fail('unresolved SP_CURVE original at '+basis.index);
    let surfaceRelation='same-address';
    if(attached!==host){
      if(attached.type!==51||host.type!==51||ptr(attached,'owner')!==face.index||
         ptr(host,'owner')!==body||originalCurve!==0)
        fail('unverified distinct SP_CURVE chart at '+basis.index);
      const A=chart(attached),B=chart(host);
      if(!A.every((a,i)=>a.every((x,j)=>x===B[i][j])))fail('distinct CYLINDER chart words disagree at '+basis.index);
      surfaceRelation='identical-cylinder-chart';
    }
    return {fin:fin.index,loop:loop.index,face:face.index,trim:trim.index,basis:basis.index,
      parameterCurve:parameterCurve.index,faceSurface:attached.index,basisSurface:host.index,originalCurve,
      finSense:sense(fin),trimSense:sense(trim),basisSense:sense(basis),surfaceRelation};
  }
  return edges.map(edge=>{
    try{
      if(ptr(edge,'curve')!==0)fail('primary EDGE curve is not literal null');
      const body=follow(edge,'owner',12).index,head=follow(edge,'fin',17),peer=follow(head,'other',17);
      if(head===peer||ptr(peer,'other')!==head.index||edgeUses.get(edge.index)!==2||
         [head,peer].some(f=>ptr(f,'edge')!==edge.index)||sense(head)!=='+'||sense(peer)!=='-')
        fail('EDGE does not own two reciprocal oriented FINs');
      const traces=[trace(head,body),trace(peer,body)];
      if(traces[0].trim===traces[1].trim)fail('the two FIN traces share one trim record');
      return {edge:edge.index,body,state:'linked',traces};
    }catch(e){
      return {edge:edge.index,state:'unsupported',reason:e.message};
    }
  });
}

module.exports={auditFinTrims};
