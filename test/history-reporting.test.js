'use strict';
const test=require('node:test'),assert=require('assert/strict');
const fs=require('fs'),path=require('path'),vm=require('vm');
const {saved}=require('../src/container/history');

const u16=v=>{const b=Buffer.alloc(2);b.writeUInt16LE(v);return b;};
const u32=v=>{const b=Buffer.alloc(4);b.writeUInt32LE(v);return b;};
const decl=name=>Buffer.concat([u16(0xffff),u16(1),u16(name.length),Buffer.from(name,'ascii')]);
const row=(version,tag,word)=>Buffer.concat([
  u32(0),u16(0),u32(0),Buffer.from([0xff,0xfe,0xff,0]),u32(version),tag,u32(1),u32(word)
]);
const history=tail=>Buffer.concat([
  decl('moVersionHistory_c'),u32(2),row(19000,decl('moDateCodeHistory_c'),0x01000000+2026138),
  row(18000,u16(0x8003),2026138),Buffer.from(tail)
]);
const read=(version,tail)=>saved(['_MO_VERSION_'+version+'/History'],()=>history(tail));
const cli=fs.readFileSync(path.join(__dirname,'../bin/sldprt.js'),'utf8');
function infoText(s){
  const output=[];
  vm.runInNewContext(cli,{
    require:name=>name==='fs'?{existsSync:()=>true}:name==='path'?path:name==='../src'?{
      info:()=>({container:'synthetic metadata',bytes:0,saved:s,display:{errors:[],faces:0,triangles:0,format:'none',surfaceTags:{}}})
    }:undefined,
    process:{argv:['node','sldprt','info','synthetic'],exitCode:0},
    console:{log:value=>output.push(value),error:value=>output.push(value)}
  });
  return output.join('\n');
}

test('History retains the documented trailer lengths and bytes',()=>{
  const tail=Array.from({length:22},(_,i)=>i),out=read(18000,tail);
  assert.deepEqual(out.historyTrailer,tail);
  assert.equal(out.historyTrailerLength,22);
  const empty=read(18000,[]);
  assert.deepEqual(empty.historyTrailer,[]);
  assert.equal(empty.historyTrailerLength,0);
  const other=read(18000,Buffer.alloc(23));
  assert.equal(other.historyTrailer,null);
  assert.equal(other.historyTrailerLength,23);
});

test('info reports disagreement between the saved version and final History row',()=>{
  const out=read(19000,[]);
  assert.equal(out.version,19000);
  assert.match(infoText(out),/Version marker 19000 differs from final History row 18000/);
  assert.equal(read(18000,[]).historyWarning,undefined);
});

test('info reports a truncated History even without a version marker',()=>{
  const out=saved(['History'],()=>Buffer.from([0]));
  assert.match(infoText(out),/History not read: History truncated/);
});


test('info labels final History row when the version marker is missing or differs',()=>{
  const unmarked=saved(['History'],()=>history([]));
  assert.equal(unmarked.version,null);
  assert.match(infoText(unmarked),/History last SolidWorks 2025, version 18000/);
  assert.doesNotMatch(infoText(read(18000,[])),/History last/);
  assert.match(infoText(read(19000,[])),/History last SolidWorks 2025, version 18000/);
});
