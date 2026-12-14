'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {iR,iZ,CORPUS}=require('./helpers/common');
const S=require('../src'),D=require('../src/display'),M=require('../src/container/modern'),G=require('../src/geom/eval');

for(const [year,prefix,ids] of [[2020,'14f9214b',[626,1875]],[2022,'a0ab30c8',[465,500,1693,1728]]]){
  const dir=CORPUS&&path.join(CORPUS,'test files online',String(year));
  const name=dir&&fs.existsSync(dir)&&fs.readdirSync(dir).find(n=>n.startsWith(prefix+'_')&&/\.sldprt$/i.test(n));
  test('thread overlay preserves the parent cylinder metadata '+prefix,{skip:name?false:'requires online fixture '+prefix},()=>{
    const input=fs.readFileSync(path.join(dir,name)),dl=Buffer.from(M.findDisplayLists(input,iR,iZ));
    const d=D.extractDisplayLists(dl,false),m=S.brep.model(S.readBrep(input).parsed);
    const parents=d.faces.filter(f=>f.metadata?.reserved[0]===1);
    assert.deepEqual(parents.map(f=>f.metadata.rawId),ids);
    assert.equal(d.overlays.length,ids.length);
    assert.equal(d.stats.metadataFaces,d.faces.length);
    for(const f of parents){
      const md=f.metadata,p=md.parameters;
      assert.equal(md.typeTag,4002);
      assert.deepEqual(md.edgeRecords.map(e=>e.typeTag),[3002,3002]);
      const labels=[...new Set(f.edgeAnnotations.map(e=>e.id).filter(Boolean))].sort();
      assert.deepEqual(md.edgeRecords.map(e=>e.id).sort(),labels);
      // The native partition can have different IDs. Verify the axis, radius and both rings.
      const hit=m.faces.filter(n=>{
        const s=n.surface;
        return s.type==='cylinder'&&Math.abs(s.r-p[6])<1e-10&&
          G.norm(G.cross(s.a,md.direction))<1e-9&&G.norm(G.cross(s.a,G.sub(p.slice(0,3),s.p)))<1e-9&&
          n.loops.length===2&&n.loops.every(l=>{
            const c=m.edges.get(l.coedges[0].edge).curve;
            return l.coedges.length===1&&c.type==='circle'&&labels.some(label=>
              f.edgeAnnotations.filter(e=>e.id===label).every(e=>e.vertices.every(j=>
                G.curveProject(c,f.vertices.slice(3*j,3*j+3)).d<1e-7)));
          });
      });
      assert.equal(hit.length,1);
    }
    const face=parents[0],overlay=d.overlays[0],id=face.metadata.offset-28;
    for(const [offset,value] of [[overlay.offset-4,3],[overlay.offset+16,2],[id-8,1],[id+4,1],
      [id+28,4001],[id+96,0xffffffff],[id+100,0xffffffff]]){
      const bad=Buffer.from(dl);
      bad.writeUInt32LE(value,offset);
      const changed=D.extractDisplayLists(bad,false).faces.find(f=>f.offset===face.offset);
      assert.equal(changed.metadata,null,'mutation at '+offset);
      assert.deepEqual(changed.triangleIndices,face.triangleIndices);
    }
  });
}

