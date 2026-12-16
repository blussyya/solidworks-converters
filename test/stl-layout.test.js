'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const S=require('../src'),{CORPUS,needsCorpus}=require('./helpers/common');
const cube=path.join(__dirname,'../samples/sw2022/C00_cube_10mm.SLDPRT');
function cli(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stl-layout-')),out=path.join(dir,'different.stl');
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return (input,...args)=>{
    if(fs.existsSync(out))fs.unlinkSync(out);
    const r=spawnSync(process.execPath,[path.join(__dirname,'../bin/sldprt.js'),'convert',input,'--stl',out,...args],{encoding:'utf8'});
    return {...r,bytes:fs.existsSync(out)?fs.readFileSync(out):null};
  };
}

test('binary layout takes the input stem and leaves the default writer alone',t=>{
  const run=cli(t),base=S.toSTL(cube),modern=run(cube,'--stl-layout','sw2022');
  assert.equal(modern.status,0,modern.stderr);
  assert.equal(modern.bytes.subarray(0,80).toString(),'solid C00_cube_10mm'.padEnd(80));
  assert.deepEqual(modern.bytes.subarray(80),base.subarray(80));
  assert.deepEqual(run(cube).bytes,base);
  for(const args of [[],['unknown'],['sw2011','--ascii'],['sw2022','--scale','1e45']]){
    const bad=run(cube,'--stl-layout',...args);
    assert.notEqual(bad.status,0);
    assert.equal(bad.bytes,null);
  }
});

test('legacy layout clears only normal zero signs and bounds the header',()=>{
  const model={faces:[{vertices:[[-0,0,0],[1,0,0],[0,0,-1]],triangles:[[0,1,2],[0,2,1]]}]};
  const write=(name,stlLayout)=>S.convert.toSTLBinary(model,{name,stlLayout});
  const a=write('x','sw2022'),b=write('x','sw2011');
  assert(!a.equals(b));
  for(let i=84;i<a.length;i+=50){
    for(let j=i;j<i+12;j+=4)assert.equal(b.readFloatLE(j),a.readFloatLE(j)||0);
    assert.deepEqual(a.subarray(i+12,i+50),b.subarray(i+12,i+50));
    assert.equal(b.readUInt32LE(i+12),0x80000000);
  }
  assert.equal(write('a'.repeat(74),'sw2011').readUInt32LE(80),2);
  for(const name of ['',undefined,'a'.repeat(75),'line\nbreak','é'])assert.throws(()=>write(name,'sw2011'),/name/);
  assert.throws(()=>write('x','invalid'),/layout/);
  assert.throws(()=>S.convert.toSTLAscii(model,{stlLayout:'sw2022'}),/binary/);
});

test('binary layout reproduces complete paired files when the saved triangles agree',needsCorpus, t=>{
  const run=cli(t);
  for(const [era,part] of [['SW2011','C18_cube_split_line'],['SW2022','C09_cube_chamfer_1mm']]){
    const dir=path.join(CORPUS,'test files new',era,part);
    const r=run(path.join(dir,'model.SLDPRT'),'--stl-layout',era.toLowerCase());
    assert.equal(r.status,0,r.stderr);
    assert.deepEqual(r.bytes,fs.readFileSync(path.join(dir,'model.STL')));
  }
});
