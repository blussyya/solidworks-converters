'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const S=require('../src'),cli=path.join(__dirname,'../bin/sldprt.js');
const opts={strictNative:true};
const shell=path.join(__dirname,'../samples/sw2011/C10_cube_shell_1mm.SLDPRT');
const named=(d,p)=>d&&fs.existsSync(d)&&fs.readdirSync(d).find(f=>f.startsWith(p)&&/\.sldprt$/i.test(f));
const refs=[
  {prefix:'d472197d',dir:process.env.SLDPRT_NATIVE_CONTROLS || process.env.SLDPRT_NATIVE_FIXTURES,by:'flag',kind:'partition',faces:4,loops:8,fins:8,volume:7284.568},
  {prefix:'5a8321d3',dir:process.env.SLDPRT_NATIVE_CONTROLS || process.env.SLDPRT_NATIVE_FIXTURES,by:'flag',kind:'partition',faces:23,loops:58,fins:76,volume:56002.937},
  {prefix:'f750218b',dir:process.env.SLDPRT_CORPUS&&path.join(process.env.SLDPRT_CORPUS,'test files online','2024'),by:'flag-and-header',kind:'archive local',faces:6,loops:6,fins:24,volume:50},
];
test('strict source inspection is distinct from a whole-solid certificate',()=>{
  const file=shell;
  assert.equal(S.readBrep(file,opts).ownership.faces,11);
  assert.throws(()=>S.toSTEP(file,opts),/strict native analytic solid/);
  assert.deepEqual(S.toSTL(file,opts),S.toSTL(file));
  assert.throws(()=>S.toSTEP(file,{...opts,mode:'mesh'}),/requires analytic mode/);
});

for(const ref of refs)test('native-only '+ref.prefix+' source, certificate and rounded STEP',t=>{
  const n=named(ref.dir,ref.prefix);
  if(!n)return t.skip('fixture directory not configured');
  const input=path.join(ref.dir,n);
  assert.equal(S.parse(input).faces.length,0);
  const r=S.readBrep(input,opts);
  assert.equal(r.configuration.by,ref.by);
  assert.equal(r.kind,ref.kind);
  assert.deepEqual([r.ownership.faces,r.ownership.loops,r.ownership.fins],[ref.faces,ref.loops,ref.fins]);
  assert.equal(r.sourceProof.section,0);
  assert.equal(r.sourceProof.member,1);
  assert.equal(r.ownership.body,r.sourceProof.body);
  if(ref.kind==='archive local'){
    assert.equal(r.sourceProof.atom,101);assert.equal(r.sourceProof.member,1);
    assert.equal(r.sourceProof.checkedEmptyHistoryStages,1);
  }
  assert.throws(()=>S.toSTL(input,opts),/requires a complete saved display mesh/);
  const step=S.toSTEP(input,opts),out=S.step.read(step.text),cert=step.report.native.certificate;
  assert.equal(step.report.bodies,1);
  assert.equal(step.report.nativeFaces,ref.faces);
  assert.equal(out.faces.length,step.report.faces);
  const v=cert.volume.estimateM3;
  assert(Math.abs(v*1e9-ref.volume)<0.00051,'certified volume in mm³');
  // Reading exported geometry and integrating does not reuse the certificate.
  const outV=S.brep.volume(out).volume;
  assert(Math.abs(outV-v)<1e-11*v,'STEP volume after mm rounding, in m³');
  const edges=new Map();
  for(const f of out.faces)for(const l of f.loops)for(const c of l.coedges){
    const a=edges.get(c.edge)||[0,0];a[+c.sense]++;edges.set(c.edge,a);
  }
  for(const a of edges.values())assert.deepEqual(a,[1,1]);
  if(ref.kind==='archive local'){
    assert.equal(cert.kind,'rectangular-solid');
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sldprt-strict-cli-'));
    try{
      const target=path.join(dir,'box.step');
      const r=spawnSync(process.execPath,[cli,'convert',input,'--strict-native','--step',target],{encoding:'utf8'});
      assert.equal(r.status,0,r.stderr);
      const report=JSON.parse(r.stdout).step.native;
      assert.equal(report.kind,'archive local');
      assert.equal(report.certificate.kind,'rectangular-solid');
      assert.equal(S.step.read(fs.readFileSync(target,'utf8')).faces.length,6);
    }finally{fs.rmSync(dir,{recursive:true,force:true});}
  }
});

test('strict CLI writes no files when certification fails',()=>{
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'sldprt-strict-cli-'));
  try{
    const stl=path.join(d,'fail.stl'),step=path.join(d,'fail.step');
    const r=spawnSync(process.execPath,[cli,'convert',shell,'--strict-native','--step',step,'--stl',stl],{encoding:'utf8'});
    assert.equal(r.status,1,r.stderr);
    assert.match(r.stderr,/strict native analytic solid/);
    assert.deepEqual(fs.readdirSync(d),[]);
  }finally{fs.rmSync(d,{recursive:true,force:true});}
});

test('strict native read never inflates the saved display or preview',()=>{
  const z=require('node:zlib'),raw=fs.readFileSync(path.join(__dirname,'../samples/sw2022/C04_cube_hole_5mm.SLDPRT'));
  const dir=S.container.modern.readDirectory(raw),seen=[];
  assert(dir.some(e=>/displaylists/i.test(e.name)));
  const codec={inflate:z.inflateSync,inflateRaw(bytes){
    const entry=dir.find(e=>e.dataStart===bytes.byteOffset-raw.byteOffset&&e.compSize===bytes.length);
    assert(entry,'inflated bytes came from the directory');
    seen.push(entry.name);
    return z.inflateRawSync(bytes);
  }};
  const r=S.readBrep(raw,{...opts,codec});
  assert.equal(r.ownership.faces,7);
  assert(seen.some(name=>name===r.source));
  assert(seen.every(name=>/(?:CMgrHdr2|Header2|ModelHeader|ModelStamps|Partition)$/.test(name)));
});

test('strict CLI volume rejects unproved geometry even when native ownership passes',()=>{
  for(const format of [[],['--json'],['--nodes']]){
    const r=spawnSync(process.execPath,[cli,'brep',shell,'--strict-native','--volume',...format],{encoding:'utf8'});
    assert.equal(r.status,1,r.stderr);
    assert.match(r.stderr,/strict native analytic solid/);
  }
  const legacy=spawnSync(process.execPath,[cli,'brep',shell,'--volume'],{encoding:'utf8'});
  assert.equal(legacy.status,0,legacy.stderr);
});
