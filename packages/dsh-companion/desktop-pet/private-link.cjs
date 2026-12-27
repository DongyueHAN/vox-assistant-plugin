'use strict';
// Electron Windows GUI processes do not support using process.stdin as the
// receive pipe. Use a random, single-use *local named pipe*, never a TCP port,
// and bind both peers to a launch-only nonce (not a DSH token or owner ticket).
const {createServer,createConnection}=require('node:net');
const {randomBytes,timingSafeEqual}=require('node:crypto');
const {readLines}=require('./protocol.cjs');
const keyOK=v=>typeof v==='string'&&/^[0-9a-f]{48}$/u.test(v);
const nameOK=v=>typeof v==='string'&&/^vox-xiaozi-[0-9a-f]{48}$/u.test(v);
const endpoint=name=>'\\\\.\\pipe\\'+name;
const eq=(a,b)=>keyOK(a)&&keyOK(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
function openChild(key,announce){
  return new Promise((resolve,reject)=>{
    if(!keyOK(key))return reject(Error('pet-no-parent'));
    const name='vox-xiaozi-'+randomBytes(24).toString('hex'),sockets=new Set();
    let selected=false;const server=createServer(sock=>{
      if(sockets.size>=5){sock.destroy();return}
      sockets.add(sock);sock.setTimeout(1000,()=>sock.destroy());
      sock.on('error',()=>sock.destroy());sock.on('close',()=>sockets.delete(sock));
      let detach;detach=readLines(sock,200,v=>{
        if(selected||v?.t!=='prove'||!eq(v.n,key)||!keyOK(v.challenge)){sock.destroy();return}
        selected=true;detach();key='';sock.setTimeout(0);clearTimeout(boot);server.close();
        for(const s of sockets)if(s!==sock)s.destroy();
        announce({t:'proved',a:v.challenge});resolve(sock);
      },()=>sock.destroy());
    });
    function fail(){if(selected)return;selected=true;clearTimeout(boot);try{server.close()}catch{}
      for(const s of sockets)s.destroy();reject(Error('pet-link'));}
    const boot=setTimeout(fail,9000);server.on('error',fail);
    server.listen({path:endpoint(name),readableAll:false,writableAll:false},()=>announce({t:'pipe',a:name}));
  });
}
function connectParent(name,key,challenge,onFailure){
  if(!nameOK(name)||!keyOK(key)||!keyOK(challenge))throw Error('pet-invalid-link');
  const socket=createConnection(endpoint(name),()=>socket.write(JSON.stringify({t:'prove',n:key,challenge})+'\n'));
  socket.on('error',onFailure);socket.on('close',onFailure);return socket;
}
module.exports={keyOK,nameOK,eq,openChild,connectParent};
