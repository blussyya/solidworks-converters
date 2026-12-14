'use strict';
/* Configuration choice from the display (src/parasolid/select.js, EXP-098). Configurations that tie
 * on face count and box are ranked by the display mesh: the SW2011 cubes with a 1 mm fillet and a
 * 1 mm chamfer share every mesh vertex position, and only the normals tell them apart. */
const test=require('node:test'),assert=require('assert/strict'),fs=require('fs'),path=require('path'),zlib=require('zlib');
const P=require('../src/parasolid/partition'),S=require('../src/parasolid/select');
const {CORPUS}=require('./helpers/common');

const DIR=CORPUS&&path.join(CORPUS,'test files new','SW2011');
const needs={skip:DIR&&fs.existsSync(DIR)?false:'no "test files new/SW2011" in the corpus'};
const cube=n=>new Uint8Array(fs.readFileSync(path.join(DIR,n,'model.SLDPRT')));
const iR=b=>zlib.inflateRawSync(b),iZ=b=>zlib.inflateSync(b);

test('a tie on face count and box goes to the shape the display mesh shows',needs,()=>{
  for(const [a,b] of [['C03_cube_fillet_1mm','C09_cube_chamfer_1mm'],['C05_cube_hole_3mm','C04_cube_hole_5mm']]){
    const cands=[a,b].map(name=>({name,parsed:P.readBody(cube(name)).parsed}));
    for(const want of [a,b]){
      const r=S.choose(cube(want),cands,iR,iZ);
      assert.deepEqual(r.matches,[a,b],want);   // the box test alone can't tell them apart
      assert.equal(r.name,want);
    }
  }
});

test('identical candidates keep the lowest',needs,()=>{
  const parsed=P.readBody(cube('C04_cube_hole_5mm')).parsed;
  const r=S.choose(cube('C04_cube_hole_5mm'),[{name:'first',parsed},{name:'second',parsed}],iR,iZ);
  assert.equal(r.name,'first');
});

// EXP-102: a plain cube with a split line fitted a filleted cube's planes when display faces could
// share a B-rep face. Each display face now needs a face of its own.
test('a split-line cube is not read as a filleted one, in either candidate order',needs,()=>{
  const names=['C03_cube_fillet_1mm','C09_cube_chamfer_1mm','C18_cube_split_line'];
  const cands=names.map(name=>({name,parsed:P.readBody(cube(name)).parsed}));
  for(const want of names)for(const order of [cands,[...cands].reverse()])
    assert.equal(S.choose(cube(want),order,iR,iZ).name,want);
});

function manager(rows,stamp){
  const u=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;};
  const tag=name=>Buffer.concat([Buffer.from([255,255,1,0,name.length,0]),Buffer.from(name)]);
  const str=s=>Buffer.concat([Buffer.from([255,254,255,s.length]),Buffer.from(s,'utf16le')]);
  const bytes=[tag('dmConfigMgrHeader_c'),Buffer.from([rows.length,0]),tag('dmConfigHeader_c')];
  for(const [i,[flag,id,value]] of rows.entries()){
    if(i)bytes.push(Buffer.from([3,128]));
    bytes.push(u(flag),str('name '+id),u(id),u(value),str(''),u(0),u(0),str(''),str(''),u(0));
  }
  return {'Contents/CMgrHdr2':Buffer.concat([...bytes,u(0)]),ModelStamps:Buffer.concat([u(0),u(stamp),u(0)])};
}

test('a stamped configuration breaks only an exact display tie',()=>{
  const file=fs.readFileSync(path.join(__dirname,'../samples/sw2022/C00_cube_10mm.SLDPRT'));
  const parsed=P.readBody(file).parsed;
  const candidates=[0,7].map(id=>({name:'Contents/Config-'+id+'-Partition',parsed}));
  const choose=s=>S.choose(file,candidates,iR,iZ,s).name;
  const valid=manager([[0,0,27],[1,7,28]],28);
  assert.equal(choose(valid),candidates[1].name);
  for(const bad of [
    {},manager([[0,0,27],[1,7,28]],27),manager([[1,0,28],[1,7,28]],28),
    manager([[0,0,28],[1,7,28]],28),manager([[0,0,27],[1,8,28]],28),
    manager([[0,0,27],[0,7,28]],28),manager([[0,7,27],[1,7,28]],28),
    {...valid,'Contents/CMgrHdr2':valid['Contents/CMgrHdr2'].subarray(0,-1)}
  ])assert.equal(choose(bad),candidates[0].name);
});

test('a manager flag cannot override the display normals',needs,()=>{
  const fillet=cube('C03_cube_fillet_1mm'),chamfer=cube('C09_cube_chamfer_1mm');
  const candidates=[fillet,chamfer].map((b,i)=>({name:'Config-'+i+'-Partition',parsed:P.readBody(b).parsed}));
  const r=S.choose(fillet,candidates,iR,iZ,manager([[0,0,27],[1,1,28]],28));
  assert.equal(r.matches.length,2);
  assert.equal(r.name,candidates[0].name);
  assert.equal(r.tieBreak,undefined);
});
