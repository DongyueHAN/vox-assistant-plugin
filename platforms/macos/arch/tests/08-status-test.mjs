import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {registerDshModelHost} from '../plugin/voice/dsh-route.mjs';
const regs=[];
const instance=registerDshModelHost({register(c){regs.push(c);return ()=>{}},registerUpgrade(){return ()=>{}}},{
  prepareCall(){throw Error('status must not call model')},stream(){throw Error('status must not call model')}
},{journal:{saveTyped(){throw Error('status must not save')},async typedStatus(id,route){
 return id===saved&&route.provider==='fixture'&&route.model==='dummy'?{key:'typed.'+id,user:'合成问句',assistant:'合成回复',source:'typed',time:1}:null
}}});
const saved='11111111-1111-1111-1111-111111111111';
async function status(reqId,provider='fixture',principal='owner'){
 const b={requestId:reqId,provider,model:'dummy'}, req=Readable.from([Buffer.from(JSON.stringify(b))]);
 Object.assign(req,{method:'POST',url:'/typed-status',headers:{host:'127.0.0.1','x-purple-intent':'check-typed','content-type':'application/json'},socket:{remoteAddress:'127.0.0.1'}});
 const res={writeHead(code){this.code=code},end(payload){this.body=JSON.parse(payload)}};
 const handler=regs.find(x=>x.path.endsWith('/typed-status')).handler;
 await handler(req,res,{principal:{kind:principal}});return res;
}
try{
 assert.equal((await status(saved)).body.state,'committed');
 assert.equal((await status('22222222-2222-2222-2222-222222222222')).body.state,'unknown');
 assert.equal((await status(saved,'other')).body.state,'unknown');
 assert.equal((await status(saved,'fixture','remote')).code,403);
}finally{instance.dispose()}
console.log('PASS: read-only scoped status, durable receipt vs unknown, no model or save, reject non-owner');
