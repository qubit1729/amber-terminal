import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.QT_OFFLINE='1';
process.env.QT_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'amber-lists-'));
const store=await import('../lib/store.js');
const {catalog,selectList,mutateList}=await import('../lib/lists.js');
const {build}=await import('../lib/fn/rrg.js');
const {listArgs,chooseList}=await import('../public/js/named-lists.js');
const {parseArgs,command}=await import('../public/js/fn/rrg.js');
const {watchCsv}=await import('../public/js/fn/workspace.js');
const holdings=[{sec:'AAPL US EQUITY',shares:10,cost:120}];
const seed=()=>store.write('state',{amberPort:structuredClone(holdings),amberWatch:{lists:{MAIN:['MSFT US EQUITY'],Europe:['VOD LN EQUITY']},names:{'MSFT US EQUITY':'Microsoft'}},unrelated:{keep:true}});
after(()=>fs.rmSync(process.env.QT_DATA_DIR,{recursive:true,force:true}));
test('legacy arrays, holdings objects, multiple watchlists and empty lists migrate without a read-time write',()=>{
 seed();const before=fs.readFileSync(path.join(process.env.QT_DATA_DIR,'state.json'),'utf8');
 assert.deepEqual(selectList('portfolio').items,holdings);
 assert.deepEqual(catalog('watchlist').lists.Europe.items,['VOD LN EQUITY']);
 assert.equal(selectList('watchlist','EUROPE').name,'Europe');
 assert.deepEqual(selectList('watchlist').names,{'MSFT US EQUITY':'Microsoft'});
 assert.deepEqual(catalog('portfolio',{amberPort:{holdings}}).lists.MAIN.items,holdings);
 assert.deepEqual(catalog('watchlist',{amberWatch:[]}).lists.MAIN.items,[]);
 assert.deepEqual(catalog('watchlist',{amberWatch:{lists:{MAIN:[]}}}).lists.MAIN.items,[]);
 assert.equal(fs.readFileSync(path.join(process.env.QT_DATA_DIR,'state.json'),'utf8'),before);
});
test('create, edit, copy, rename and delete isolate lists, retain legacy data and make a backup',()=>{
 seed();let c=mutateList('portfolio',{action:'create',name:'G10'});const id=c.selectedId;
 assert.deepEqual(selectList('portfolio').items,holdings);
 c=mutateList('portfolio',{action:'items',id,revision:0,items:[{sec:'YUMC',shares:3,cost:null}]});
 const cp=mutateList('portfolio',{action:'copy',id,revision:1,name:'G10 copy'}).selectedId;
 mutateList('portfolio',{action:'items',id:cp,revision:0,items:[]});
 assert.equal(selectList('portfolio',id).items.length,1);
 mutateList('portfolio',{action:'rename',id,revision:1,name:'Long term'});
 assert.equal(selectList('portfolio',id).name,'Long term');
 mutateList('portfolio',{action:'delete',id:cp,revision:1});
 assert.throws(()=>selectList('portfolio',cp),e=>e.status===404);
 assert.deepEqual(store.read('state',{}).unrelated,{keep:true});
 assert.deepEqual(store.read('state-before-named-lists',{}).amberPort,holdings);
});
test('editing different lists merges fresh state; stale edits to the same list are refused',()=>{
 seed();const id=mutateList('watchlist',{action:'create',name:'Candidates'}).selectedId;
 mutateList('watchlist',{action:'items',id,revision:0,items:['YUMC US EQUITY']});
 mutateList('watchlist',{action:'items',id:'MAIN',revision:0,items:['GOOG US EQUITY']});
 assert.deepEqual(selectList('watchlist',id).items,['YUMC US EQUITY']);
 assert.throws(()=>mutateList('watchlist',{action:'items',id:'MAIN',revision:0,items:[]}),e=>e.status===409);
 assert.deepEqual(selectList('watchlist','MAIN').items,['GOOG US EQUITY']);
 assert.deepEqual(store.read('state',{}).amberWatch.lists[id],['YUMC US EQUITY']);
});
test('duplicate names, bad items, unknown IDs and deleting the last list fail without data loss',()=>{
 seed();const before=store.read('state',{});
 for(const body of [{action:'create',name:'Main'},{action:'rename',id:'MAIN',revision:0,name:''},{action:'items',id:'MAIN',revision:0,items:[{sec:'AAPL',shares:NaN}]}])assert.throws(()=>mutateList('portfolio',body));
 assert.throws(()=>mutateList('portfolio',{action:'delete',id:'MAIN',revision:0}),/at least one/);
 assert.throws(()=>mutateList('portfolio',{action:'copy',id:'__proto__',revision:0,name:'Bad'}),e=>e.status===404);
 assert.deepEqual(store.read('state',{}),before);
});
test('RRG commands preserve panel IDs across timeframe and tail changes',()=>{
 const o=parseArgs(['PORT','LIST=G10','DAILY','TAIL=12']);
 assert.equal(o.list,'G10');assert.equal(o.mode,'PORT');
 assert.equal(command({...o,tf:'WEEKLY'}),'RRG PORT WEEKLY BENCH=SPY TAIL=12 LIST=G10');
 assert.deepEqual(listArgs(['LIST=MAIN','ADD','YUMC','2','10']),{id:'MAIN',args:['ADD','YUMC','2','10']});
 assert.equal(chooseList(catalog('portfolio'),'deleted'),null);
});
test('RRG reads the selected holdings on the server and ignores supplied symbols for a saved list',async()=>{
 seed();const id=mutateList('portfolio',{action:'create',name:'Second'}).selectedId;
 mutateList('portfolio',{action:'items',id,revision:0,items:[{sec:'YUMC US EQUITY',shares:2,cost:null}]});
 const bars=Array.from({length:900},(_,i)=>({time:Date.UTC(2023,0,1+i)/1000,close:100+i/10}));
 const calls=[];const d=await build({mode:'PORT',list:id,symbols:'MSFT'},async s=>{calls.push(s);return{candles:bars,provider:'test'};});
 assert.equal(d.listId,id);assert.equal(d.listName,'Second');assert.equal(d.rows.length,1);assert.match(d.rows[0].symbol,/YUMC/);assert.ok(!calls.includes('MSFT'));
 await assert.rejects(build({mode:'PORT',list:'deleted'},async()=>{}),e=>e.status===404);
});
test('watchlist CSV accepts Excel separators and one symbol per row, rejects ambiguous tables',()=>{
 assert.deepEqual(watchCsv('Ticker;Name\r\nYUMC;Yum China\r\n"VOD LN EQUITY";Vodafone'),['YUMC','VOD LN EQUITY']);
 assert.deepEqual(watchCsv('YUMC\nMSFT\nYUMC'),['YUMC','MSFT']);
 assert.throws(()=>watchCsv('Name,Value\nAlpha,12'),/column/);
 assert.throws(()=>watchCsv('Symbol\n'),/no securities/);
});
test('HTTP list actions enforce the existing write header, revision checks and survive a reload',async()=>{
 seed();const {start}=await import('../server.js');const {server,port}=await start(39800+Math.floor(Math.random()*500));
 const base=`http://127.0.0.1:${port}/api/lists?kind=portfolio`;
 try {
  assert.equal((await fetch(base,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,403);
  const response=await fetch(base,{method:'POST',headers:{'Content-Type':'application/json','x-qt':'1'},body:JSON.stringify({action:'create',name:'HTTP portfolio'})});
  assert.equal(response.status,200);const saved=await response.json();
  const reloaded=await(await fetch(base)).json();assert.equal(reloaded.lists[saved.selectedId].name,'HTTP portfolio');
  const invalid=await fetch(base,{method:'POST',headers:{'Content-Type':'application/json','x-qt':'1'},body:JSON.stringify({action:'items',id:'MAIN',revision:99,items:[]})});assert.equal(invalid.status,409);
 } finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
