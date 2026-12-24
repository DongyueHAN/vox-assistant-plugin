import {lstatSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';

// Executable is fixed by the bundle. No provider settings, PATH or chat data.
const path=fileURLToPath(new URL('./native/xiaozi-playback',import.meta.url));
export function defaultOutput(player=path){
  if(process.env.XIAOZI_OUTPUT)return process.env.XIAOZI_OUTPUT;
  try{return lstatSync(player).isFile()?'cpal':'web'}catch{return 'web'}
}
export function openOutput(mode,event,fault,player=path){
  const proc=spawn(player,[mode==='silent'?'--session-silent':'--session'],{
    stdio:['pipe','pipe','ignore','pipe'],env:{PATH:'',XIAOZI_CONTROL:'fd3'}
  });
  const control=proc.stdio[3];
  let closed=false,ready=false;
  const pending=new Map();
  const failed=()=>{if(!closed)fault('native-output')};
  const boot=setTimeout(failed,5000);
  for(const s of [proc,proc.stdin,proc.stdout,control])s.on('error',failed);
  proc.once('exit',failed);
  const lines=createInterface({input:proc.stdout});
  lines.on('line',line=>{
    if(closed)return;
    if(!ready&&line==='ready'){ready=true;clearTimeout(boot);return}
    const [kind,...parts]=line.split(' '),values=parts.map(Number);
    if(!ready||values.some(v=>!Number.isSafeInteger(v)||v<0))return failed();
    const [id,bytes,level,gaps,longest,first]=values;
    if(kind==='cut'&&values.length===3&&level===1&&pending.has(id)){
      clearTimeout(pending.get(id));pending.delete(id);
      event({kind,id,us:bytes});return;
    }
    if(kind!=='pos'||values.length!==6||!id||!bytes||bytes%2||level>1000)return failed();
    event({kind,id,bytes,level,gaps,longest,first});
  });
  return {
    write(frame){
      if(closed||proc.stdin.writableLength>192000)return false;
      const packet=Buffer.allocUnsafe(frame.length+2);
      packet.writeUInt16BE(frame.length);frame.copy(packet,2);
      proc.stdin.write(packet);return true;
    },
    cancel(id){
      if(closed||pending.has(id))return;
      const packet=Buffer.alloc(4);packet.writeUInt32BE(id);
      pending.set(id,setTimeout(failed,1000));control.write(packet);
    },
    close(){
      if(closed)return;
      closed=true;clearTimeout(boot);
      for(const t of pending.values())clearTimeout(t);
      lines.close();control.destroy();proc.stdin.destroy();proc.kill();
    }
  };
}
