'use strict';
// Run from the converter root with a part and an optional binary mm STL.
// A sibling STL is a comparison only. Never assume its export settings match the display.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const S=require('../../src'),modern=require('../../src/container/modern'),ole=require('../../src/container/ole');
const {iR,iZ}=require('./common');

// Read the two raw arrays without the face reader, its offsets or its index buffer.
// Share the container decoder. Only the known strip + float3 position/normal grammar is covered.
function stored(bytes){
  const legacy=modern.isOLE2(bytes);
  const data=legacy?ole.displayLists(bytes,iZ).bytes:modern.findDisplayLists(bytes,iR,iZ);
  const b=Buffer.from(data),word=i=>b.readUInt32LE(i);
  const header=Buffer.from('040000000800000002000000','hex');
  const xyz=i=>i+16<=b.length&&word(i)===12&&word(i+4)===100&&word(i+8)===2;
  const records=[];
  for(let i=b.indexOf(header);i>=0;i=b.indexOf(header,i+1)){
    if(i+16>b.length)continue;
    const count=word(i+12),pos=i+16+4*count;
    if(!xyz(pos))continue;
    const n=word(pos+12),norm=pos+16+12*n,end=norm+16+12*n;
    if(!xyz(norm)||word(norm+12)!==n||end+4>b.length)continue;
    if(!legacy&&word(end)===1)continue; // cosmetic thread overlay
    const lengths=Array.from({length:count},(_,j)=>word(i+16+4*j));
    assert(lengths.every(x=>x>=3)&&lengths.reduce((a,x)=>a+x,0)===n);
    const indices=[];
    let next=0;
    for(const length of lengths){
      const last=next+length;
      let left=next++,right=next++,replaceLeft=true;
      while(next<last){
        indices.push(left,right,next);
        if(replaceLeft)left=next;else right=next;
        next++;replaceLeft=!replaceLeft;
      }
    }
    records.push({lengths,indices,positions:b.subarray(pos+16,norm),normals:b.subarray(norm+16,end)});
  }
  return records;
}

function triangles(stl){
  const count=stl.readUInt32LE(80);
  assert.equal(stl.length,84+50*count);
  return Array.from({length:count},(_,i)=>{
    const start=96+50*i;
    return [0,12,24].map(d=>stl.toString('hex',start+d,start+d+12));
  });
}

// Cyclic rotation preserves winding. Sorting three points does not.
// Keep duplicates in all three comparisons and keep signed zero bits.
function compare(a,b){
  const canonical=t=>[t.join(''),[t[1],t[2],t[0]].join(''),[t[2],t[0],t[1]].join('')].sort()[0];
  const same=(x,y)=>x.length===y.length&&x.every((v,i)=>v===y[i]);
  const bag=key=>same(a.map(key).sort(),b.map(key).sort());
  return {ordered:same(a.map(t=>t.join('')),b.map(t=>t.join(''))),
    oriented:bag(canonical),unoriented:bag(t=>[...t].sort().join(''))};
}

function check(bytes,stl,scale){
  const raw=stored(bytes),p=S.parse(bytes);
  assert.deepEqual(p.errors,[]);
  assert.deepEqual(p.rejected,[]);
  assert(raw.length>0,'no stored mesh to compare');
  assert.equal(raw.length,p.faces.length);
  const expected=[];
  let strips=0,vertices=0;
  raw.forEach(({lengths,indices,positions,normals},i)=>{
    const f=p.faces[i];
    assert.deepEqual(f.stripLengths,lengths);
    assert.deepEqual(Array.from(f.triangleIndices),indices);
    strips+=lengths.length;
    vertices+=positions.length/12;
    const scaled=Buffer.alloc(positions.length);
    for(let j=0;j<positions.length;j+=4){
      assert.equal(f.vertices[j/4],positions.readFloatLE(j));
      assert.equal(f.normals[j/4],normals.readFloatLE(j));
      scaled.writeFloatLE(positions.readFloatLE(j)*scale,j);
    }
    const point=v=>scaled.toString('hex',12*v,12*v+12);
    for(let j=0;j<indices.length;j+=3)expected.push(indices.slice(j,j+3).map(point));
  });
  const actual=triangles(stl);
  assert.equal(actual.length,expected.length);
  expected.forEach((t,i)=>assert.deepEqual(actual[i],t,'triangle '+i));
  return {faces:raw.length,vertices,strips,triangles:actual.length,metadata:p.stats.metadataFaces,
    overlays:p.overlays.length,warnings:p.warnings.length};
}

module.exports={stored,triangles,compare,check};
if(require.main===module){
  const [part,reference]=process.argv.slice(2),bytes=fs.readFileSync(part);
  const mm=S.toSTL(bytes),result=check(bytes,mm,1000);
  check(bytes,S.toSTL(bytes,{scale:1}),1);
  if(reference){
    const other=triangles(fs.readFileSync(reference));
    result.external={settings:'unverified',triangles:other.length,...compare(triangles(mm),other)};
  }
  console.log(JSON.stringify({file:path.basename(part),...result}));
}
