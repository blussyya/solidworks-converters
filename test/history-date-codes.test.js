'use strict';
const test=require('node:test'),assert=require('assert/strict');
const {parseHistory,saved}=require('../src/container/history');

const u16=v=>{const b=Buffer.alloc(2);b.writeUInt16LE(v);return b;};
const u32=v=>{const b=Buffer.alloc(4);b.writeUInt32LE(v);return b;};
const decl=name=>Buffer.concat([u16(0xffff),u16(1),u16(name.length),Buffer.from(name,'ascii')]);
const row=(version,words,tag)=>Buffer.concat([
  u32(0),u16(0),u32(0),Buffer.from([0xff,0xfe,0xff,0]),u32(version),tag,u32(words.length),...words.map(u32)
]);
const history=(...rows)=>Buffer.concat([decl('moVersionHistory_c'),u32(rows.length),...rows]);
const dateClass=decl('moDateCodeHistory_c');

test('History preserves all build dates in archive order',()=>{
  const first=0x01000000+2022200,second=2022184;
  const b=history(row(15000,[first,second],dateClass),row(18000,[2025007],u16(0x8003)));
  const rows=parseHistory(b);
  assert.equal(rows.length,2);
  assert.deepEqual(rows[0],{
    version:15000,release:'SolidWorks 2022',date:{year:2022,day:184},created:true,time:null,comment:'',
    dateCodes:[{raw:first,highByte:1,date:{year:2022,day:200}},{raw:second,highByte:0,date:{year:2022,day:184}}]
  });
  assert.deepEqual(rows[1],{
    version:18000,release:'SolidWorks 2025',date:{year:2025,day:7},created:false,time:null,comment:'',
    dateCodes:[{raw:2025007,highByte:0,date:{year:2025,day:7}}]
  });
  const out=saved(['_MO_VERSION_18000/History'],()=>b);
  assert.equal(out.error,undefined);
  assert.equal(out.version,18000);
  assert.deepEqual(out.history,rows);
});

test('empty and zero date lists preserve the previous date and created values',()=>{
  const rows=parseHistory(history(row(19000,[],dateClass),row(19000,[0],u16(0x8003)),
    row(19000,[0x01000000,0x80000000],u16(0x8003))));
  assert.deepEqual(rows.map(({date,created,dateCodes})=>({date,created,dateCodes})),[
    {date:null,created:false,dateCodes:[]},
    {date:null,created:false,dateCodes:[{raw:0,highByte:0,date:null}]},
    {date:null,created:true,dateCodes:[{raw:0x01000000,highByte:1,date:null},{raw:0x80000000,highByte:128,date:null}]}
  ]);
});
