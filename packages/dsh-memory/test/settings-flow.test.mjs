// Render the shipped settings module with an in-memory hook driver; not an Electron screenshot.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {webcrypto as crypto} from 'node:crypto';
const tick=()=>new Promise(ok=>setImmediate(ok));
test('settings renders provenance and route disclosure; organizing dispatches only on explicit second click',async()=>{
 const calls=[],hooks=[],effects=[];let cursor=0,entry,section;
 const state={records:[{id:'M1',scope:'personal',text:'原文',revision:2,kind:'fact',state:'active',createdAt:1,updatedAt:2,validFrom:1,validTo:null,source:{sessionId:'S1',seq:9,quote:'原始声明'}}],inactive:[],bindings:[],scopes:['personal'],previews:{personal:'可见'},candidates:[],grants:[],model:{provider:'mock-provider',model:'local-test'}};
 const react={createElement:(type,props,...children)=>({type,props:props??{},children:children.flat(Infinity)}),
  useState(initial){const i=cursor++;if(!(i in hooks))hooks[i]=initial;return[hooks[i],v=>{hooks[i]=typeof v==='function'?v(hooks[i]):v}]},
  useEffect(fn,deps){const i=cursor++,old=hooks[i];if(!old||deps.some((x,j)=>x!==old[j])){effects.push(fn);hooks[i]=deps}}};
 vm.runInNewContext(readFileSync(new URL('../client.js',import.meta.url),'utf8'),{window:{__ModuleLoader__:{load(o){entry=o.factory(()=>react)}}},AbortController,crypto});
 entry.apply({slots:{inject:(_n,cb)=>cb(),register:(_s,fn)=>{section=fn}},connection:{rpc:{async call(channel,method,payload){calls.push({channel,method,payload});return{ok:true,value:method==='state'?state:{changed:0,unresolved:[],message:'整理完成'}}}}}});
 const panel=section(),render=()=>{cursor=0;return panel.type(panel.props)},visit=(n,pred)=>{if(!n||typeof n!=='object')return;if(typeof n.type==='function')return visit(n.type(n.props),pred);if(pred(n))return n;for(const c of n.children??[]){const v=visit(c,pred);if(v)return v}};
 const button=(tree,name)=>visit(tree,n=>n.type==='button'&&n.children.includes(name));render();effects.splice(0).forEach(e=>e());await tick();
 let tree=render();assert.ok(visit(tree,n=>n.children.some(c=>typeof c==='string'&&c.includes('会话 S1'))));assert.ok(button(tree,'去重 / 去矛盾'));assert.ok(!button(tree,'确认调用一次并整理'));
 button(tree,'去重 / 去矛盾').props.onClick();tree=render();assert.ok(visit(tree,n=>n.children.some(c=>typeof c==='string'&&c.includes('mock-provider / local-test')&&c.includes('离开本机'))));
 assert.equal(calls.filter(x=>x.method==='action').length,0);await button(tree,'确认调用一次并整理').props.onClick();
 const actions=calls.filter(x=>x.method==='action');assert.equal(actions.length,1);assert.equal(actions[0].channel,'/vox-memory');assert.equal(actions[0].payload.manual,true);assert.equal(actions[0].payload.scope,'personal');assert.equal(actions[0].payload.provider,'mock-provider');
});
