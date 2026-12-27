// Transport counters only; does not access headers, body, credentials or response text.
import {channel} from 'node:diagnostics_channel';
import {AsyncLocalStorage} from 'node:async_hooks';
export function createTransportObserver(ctx){
 const storage=new AsyncLocalStorage(),rows=[],requests=new WeakMap();
 for(const [name,key] of [['undici:request:create','created'],['undici:client:sendHeaders','sendHeaders'],['undici:request:bodySent','bodySent'],['undici:request:headers','response'],['undici:request:error','error']]){
  const ch=channel(name),on=data=>{
   const req=data?.request;if(!req||typeof req!=='object')return;
   let row=requests.get(req);
   if(key==='created'){
    let ok=false;
    try{const url=new URL(req.path,String(req.origin));ok=req.method==='POST'&&/\/messages\/?$/u.test(url.pathname)&&url.protocol==='https:'&&/(?:^|\.)deepseek\.com$/iu.test(url.hostname)}catch{}
    if(!ok)return;
    row={ordinal:rows.length+1,streamOrdinal:storage.getStore()?.ordinal??null,created:0,sendHeaders:0,bodySent:0,response:0,error:0,statusClass:null};
    rows.push(row);requests.set(req,row);
   }
   if(row){row[key]++;if(key==='response'){const n=data.response?.statusCode;row.statusClass=Number.isInteger(n)?Math.trunc(n/100):null}}
  };
  ch.subscribe(on);ctx.effect(()=>()=>ch.unsubscribe(on));
 }
 async function* iterate(rec,next){
   const iterator=storage.run(rec,()=>next()[Symbol.asyncIterator]());
   try{while(true){const item=await storage.run(rec,()=>iterator.next());if(item.done)break;yield item.value}}
   finally{if(iterator.return)await storage.run(rec,()=>iterator.return())}
 }
 return {rows,iterate};
}