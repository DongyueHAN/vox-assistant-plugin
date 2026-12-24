import {z} from 'zod';

// A durable, opaque success cursor. Folding metadata neither opens another
// session nor reads prompts/replies. No new terminal, model call or polling.
const seq=z.number().int().min(-1);
const stateSchema=z.object({open:z.number().int().nonnegative().nullable(),human:z.boolean(),spoken:z.boolean(),last:seq}).strict();
export const turnCompletion={
  key:'voxCompanionTurnCompletion',stateVersion:1,stateSchema,
  init:()=>({open:null,human:false,spoken:false,last:-1}),
  apply(state,event){
    const d=event.data;
    switch(event.type){
      case 'turn/start':
        return {...state,open:d.turn,human:false,spoken:false};
      case 'user/message': {
        if(state.open===null || event.surfaceOp!=='append')return state;
        const source=d.source;
        if(source?.kind!=='user'&&source?.kind!=='retry')return state;
        const spoken=state.spoken || (typeof source.rpcId==='string' && source.rpcId.startsWith('vox-spoken-'));
        return state.human && spoken===state.spoken ? state : {...state,human:true,spoken};
      }
      case 'turn/end':
        if(state.open!==d.turn)return state;
        return {open:null,human:false,spoken:false,last:state.human&&!state.spoken&&d.reason?.kind==='completed'?event.seq:state.last};
      default:return state;
    }
  },
  wire:{summary:true,viewSchema:seq,view:state=>state.last}
};
