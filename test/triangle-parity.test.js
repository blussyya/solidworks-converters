'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const {check,compare,triangles}=require('./helpers/triangle-parity');
const {walk}=require('./helpers/corpus');
const S=require('../src');

test('CLI binary STL preserves saved strip order and float32 positions at metre and mm scales',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sldprt-parity-')),out=path.join(dir,'out.stl');
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const files=walk(path.join(__dirname,'..','samples'));
  assert(files.length);
  for(const file of files)for(const scale of [1,1000]){
    const result=JSON.parse(execFileSync(process.execPath,[path.join(__dirname,'..','bin','sldprt.js'),
      'convert',file,'--stl',out,'--scale',String(scale)],{encoding:'utf8'}));
    assert.equal(result.mesh,'display mesh');
    const measured=check(fs.readFileSync(file),fs.readFileSync(out),scale);
    assert.equal(measured.triangles,result.triangles);
  }
});

test('coordinate parity separates order, winding, duplicates and single-bit changes',()=>{
  const stl=S.toSTL(path.join(__dirname,'..','samples','sw2022','C00_cube_10mm.SLDPRT'));
  const a=triangles(stl),[x,y,z]=a[0];
  const rotated={ordered:false,oriented:true,unoriented:true};
  const different={ordered:false,oriented:false,unoriented:false};
  assert.deepEqual(compare(a,a),{...rotated,ordered:true});
  assert.deepEqual(compare(a,[...a].reverse()),rotated);
  assert.deepEqual(compare(a,[[y,z,x],...a.slice(1)]),rotated);
  assert.deepEqual(compare(a,[[y,x,z],...a.slice(1)]),{...rotated,oriented:false});
  assert.deepEqual(compare(a,[a[1],...a.slice(1)]),different);
  assert.deepEqual(compare(a,a.slice(1)),different);
  const changed=Buffer.from(stl);
  changed[96]^=1;
  assert.deepEqual(compare(a,triangles(changed)),different);
  assert.throws(()=>triangles(stl.subarray(0,-1)));
});

// Optional independently captured SolidWorks display triangles, serialized as binary
// STL in metres without an STL retessellation. Paths are relative to the manifest.
// Each settings object describes the same saved state as recorded at save and capture.
function verifyCapture({saved,captured,partSha256,referenceSha256},part,reference){
  const sha=b=>require('node:crypto').createHash('sha256').update(b).digest('hex');
  assert.equal(sha(part),partSha256);
  assert.equal(sha(reference),referenceSha256);
  for(const key of ['build','configuration','imageQuality','units','source']){
    assert(Object.hasOwn(saved,key)&&saved[key]!=null&&String(saved[key]).trim(),key);
  }
  assert.equal(saved.units,'m');
  assert.equal(saved.source,'display');
  assert.deepEqual(captured,saved,'save and capture settings differ');
  return compare(triangles(S.toSTL(part,{scale:1})),triangles(reference));
}

test('reference gate rejects a settings change or a different capture',()=>{
  const part=fs.readFileSync(path.join(__dirname,'..','samples','sw2022','C00_cube_10mm.SLDPRT'));
  const reference=S.toSTL(part,{scale:1});
  const {sha256}=require('./helpers/common');
  const saved={build:'synthetic',configuration:'Default',imageQuality:0.5,units:'m',source:'display'};
  const manifest={saved,captured:{...saved},partSha256:sha256(part),referenceSha256:sha256(reference)};
  assert(verifyCapture(manifest,part,reference).ordered);
  assert.throws(()=>verifyCapture({...manifest,captured:{...saved,imageQuality:0.6}},part,reference),/settings differ/);
  assert.throws(()=>verifyCapture(manifest,part,reference.subarray(0,-1)));
});

const manifestFile=process.env.SLDPRT_DISPLAY_CAPTURE;
test('independent SolidWorks display capture matches at the declared level',
  {skip:manifestFile?false:'set SLDPRT_DISPLAY_CAPTURE to a matched capture manifest'},t=>{
    const m=JSON.parse(fs.readFileSync(manifestFile,'utf8'));
    const read=f=>fs.readFileSync(path.resolve(path.dirname(manifestFile),f));
    const part=read(m.part),reference=read(m.reference);
    check(part,S.toSTL(part,{scale:1}),1);
    const result=verifyCapture(m,part,reference);
    t.diagnostic(JSON.stringify(result));
    assert(['ordered','oriented'].includes(m.level));
    assert(result[m.level],m.level+' display parity');
  });
