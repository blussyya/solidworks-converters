'use strict';
const test=require('node:test'),assert=require('assert/strict');
const {release}=require('../src/container/history');

test('official release codes through 2026',()=>{
  const cases=[
    [44,'95'],[243,'96'],[483,'97'],[629,'97 Plus'],[822,'98'],[1008,'98 Plus'],[1137,'99'],
    [1500,'2000'],[1750,'2001'],[1950,'2001 Plus'],[2200,'2003'],[2500,'2004'],[2800,'2005'],
    [3100,'2006'],[3400,'2007'],[3800,'2008'],[4100,'2009'],[4400,'2010'],[4700,'2011'],
    [5000,'2012'],[6000,'2013'],[7000,'2014'],[8000,'2015'],[9000,'2016'],[10000,'2017'],
    [11000,'2018'],[12000,'2019'],[13000,'2020'],[14000,'2021'],[15000,'2022'],[16000,'2023'],
    [17000,'2024'],[18000,'2025'],[19000,'2026']
  ];
  for(const [code,year] of cases)assert.equal(release(code),'SolidWorks '+year,String(code));
});

test('unlisted positive codes retain their actual number',()=>{
  for(const code of [12,43,45,242,627,628,630,2199,5999,6001,19100,20000])
    assert.equal(release(code),'Unknown SolidWorks release ('+code+')');
});

test('invalid release codes still return null',()=>{
  for(const code of [0,-1,NaN,Infinity,1.5,null,undefined,'629'])
    assert.equal(release(code),null);
});
