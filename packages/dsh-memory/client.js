window.__ModuleLoader__.load({
  id: '@vox/dsh-memory',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const {useState, useEffect,useRef} = React;

    const CSS = `
      .vox-memory-page { max-width: 820px; margin: 0 auto; padding: 24px 28px 64px; color: var(--dsw-alias-label-primary); }
      .vox-memory-head h1 { margin: 2px 0 8px; font-size: 24px; line-height: 1.25; }
      .vox-memory-kicker { font-size: 11px; letter-spacing: .12em; color: var(--dsw-alias-label-secondary); }
      .vox-memory-subtle { color: var(--dsw-alias-label-secondary); line-height: 1.6; }
      .vox-memory-card { margin-top: 16px; padding: 16px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }
      .vox-memory-card h2 { margin: 0 0 4px; font-size: 16px; line-height: 1.4; }
      .vox-memory-card h3 { margin: 14px 0 6px; font-size: 13px; }
      .vox-memory-card p { margin: 6px 0; }
      .vox-memory-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .vox-memory-toolbar { justify-content: space-between; }
      .vox-memory-toolbar label { display: flex; gap: 8px; align-items: center; font-size: 13px; color: var(--dsw-alias-label-secondary); }
      .vox-memory-select, .vox-memory-input, .vox-memory-textarea { box-sizing: border-box; border: 1px solid var(--dsw-alias-border-l2); border-radius: 6px; background: var(--dsw-alias-bg-base); color: inherit; padding: 7px 9px; font: inherit; }
      .vox-memory-input, .vox-memory-textarea { width: 100%; }
      .vox-memory-textarea { resize: vertical; min-height: 72px; line-height: 1.5; }
      .vox-memory-btn { border: 1px solid var(--dsw-alias-border-l2); border-radius: 6px; background: transparent; color: inherit; padding: 5px 10px; font: inherit; cursor: pointer; }
      .vox-memory-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
      .vox-memory-btn:disabled { opacity: .45; cursor: default; }
      .vox-memory-btn-primary { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); }
      .vox-memory-btn-danger { border-color: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-state-error-primary); }
      .vox-memory-badge { display: inline-block; border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; padding: 1px 7px; font-size: 11px; color: var(--dsw-alias-label-secondary); }
      .vox-memory-mono { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
      .vox-memory-stats { margin-top: 10px; display: flex; gap: 16px; flex-wrap: wrap; font-size: 12px; color: var(--dsw-alias-label-secondary); }
      .vox-memory-preview { margin-top: 12px; padding: 10px; border-radius: 6px; background: var(--dsw-alias-bg-layer-2); white-space: pre-wrap; overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; line-height: 1.55; }
      .vox-memory-list { display: flex; flex-direction: column; }
      .vox-memory-item { padding: 12px 0; border-top: 1px solid var(--dsw-alias-border-l1); }
      .vox-memory-item:first-child { border-top: 0; }
      .vox-memory-text { margin: 7px 0; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.55; }
      .vox-memory-quote { margin: 6px 0 0; padding-left: 10px; border-left: 2px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary); white-space: pre-wrap; overflow-wrap: anywhere; }
      .vox-memory-alert { margin-top: 12px; padding: 10px 12px; border: 1px solid var(--dsw-alias-state-error-primary); border-radius: 8px; color: var(--dsw-alias-state-error-primary); }
      .vox-memory-notice { margin-top: 12px; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; }
      .vox-memory-danger { border-color: var(--dsw-alias-state-error-primary); }
      .vox-memory-danger summary { cursor: pointer; color: var(--dsw-alias-state-error-primary); font-weight: 600; }
      .vox-memory-help { font-size: 12px; color: var(--dsw-alias-label-secondary); line-height: 1.55; }
      .vox-memory-gap { height: 8px; }
      .vox-memory-editor { display: flex; flex-direction: column; gap: 8px; min-width: 0; height: auto; margin-top: 8px; }
      .vox-memory-editor .vox-memory-textarea { display: block; flex-shrink: 0; }
      .vox-memory-editor .vox-memory-row { flex-shrink: 0; }
      @media (max-width: 640px) { .vox-memory-page { padding: 16px 14px 48px; } .vox-memory-card { padding: 13px; } }
    `;

    function shortId(id, length = 18) {
      const value = String(id ?? '');
      return value.length > length ? value.slice(0, length - 1) + '…' : value;
    }

    function dateOf(milliseconds) {
      const date = new Date(milliseconds);
      return Number.isNaN(date.valueOf()) ? '' : date.toLocaleString('zh-CN');
    }

    function scopeName(scope,workspaces=[]) {
      if(scope==='personal')return '个人';
      const w=workspaces.find(w=>w.scope===scope);
      return w?'工作区 · '+w.title+(workspaces.filter(x=>x.title===w.title).length>1?'（'+w.id+'）':''):'工作区（名称不可用） · '+String(scope??'').slice('workspace:'.length);
    }

    function bindingName(source) {
      return source==='preset'?'自动默认绑定':source==='user'?'手动绑定':'旧版绑定（来源未标明）';
    }

    function roleName(role) {
      return {xiaozi:'小紫会话',ordinary:'普通 DSH 会话',derived:'子会话 / 派生会话',unknown:'模式待核实'}[role]??'会话';
    }

    function kindName(kind) {
      if (kind === 'preference') return '偏好';
      if (kind === 'instruction') return '指令';
      return '事实';
    }

    function sourceLine(source,candidateId) {
      const s=source??{};
      let label=s.rule&&s.sessionId&&s.kind==='user'?'自动学习（小紫用户陈述）':
        s.actor==='vox-memory-ui'?'人工录入 / 纠正（设置）':s.actor==='command'?'人工命令':
        candidateId?'旧版提案，经用户确认':s.kind==='model'?'模型提案（需用户确认）':s.sessionId?'会话来源（机制未标明）':s.actor?'用户 / 其他来源 · '+s.actor:'用户来源（机制未标明）';
      if(s.sessionId)label+=' · 会话 '+s.sessionId+(s.seq==null?'':' · 事件 '+s.seq);
      if(s.maintenance)label+=' · 手动整理修订';
      return '记忆来源：'+label;
    }

    function SourceDetails({source}) {
      if (!source?.quote) return null;
      return h('details', {className: 'vox-memory-help'},
        h('summary', null, '原始依据'),
        h('blockquote', {className: 'vox-memory-quote'}, source.quote));
    }

    const phaseLabel={preparing:'正在准备',calling:'正在调用模型',validating:'正在校验',committing:'正在提交',committed:'已提交，等待本地检查点',succeeded:'整理完成',failed:'整理失败',interrupted:'整理中断',unknown:'结果未确认'};
    const activePhases=new Set(['preparing','calling','validating','committing']);
    const phaseOrder=Object.keys(phaseLabel);
    function needsVerification(run) {
      return run.phase==='committed'||run.checkpointPending===true||
        run.phase==='unknown'&&run.code!=='LEGACY_UNKNOWN';
    }
    // A finished RPC and an in-flight status read may arrive in either order.
    // A durable commit receipt wins over an unconfirmed outcome for this ID.
    function newerRun(previous,next) {
      if(!previous)return next;
      if(!next)return previous;
      const receipt=run=>run.phase==='succeeded'?2:run.phase==='committed'?1:0;
      const delta=receipt(next)-receipt(previous);
      if(delta)return delta>0?next:previous;
      if(activePhases.has(previous.phase)!==activePhases.has(next.phase))return activePhases.has(next.phase)?previous:next;
      if(previous.updatedAt!==next.updatedAt)return next.updatedAt>previous.updatedAt?next:previous;
      return phaseOrder.indexOf(next.phase)>=phaseOrder.indexOf(previous.phase)?next:previous;
    }

    function MemorySettings({callHost}) {
      const [state, setState] = useState(null);
      const [loading, setLoading] = useState(true);
      const [reload, setReload] = useState(0);
      const [error, setError] = useState('');
      const [notice, setNotice] = useState('');
      const [scope, setScope] = useState('personal');
      const [busy, setBusy] = useState('');
      const [editing, setEditing] = useState(null);
      const [deleting, setDeleting] = useState(null);
      const [sourceId,setSourceId]=useState('');
      const [bindId,setBindId]=useState(''),[bindValue,setBindValue]=useState('personal');
      const [catalogs,setCatalogs]=useState({}),[catalogQueries,setCatalogQueries]=useState({history:'',binding:''});
      const [localFeedback,setLocalFeedback]=useState({});
      const catalogFlights=useRef(new Map());
      const [review,setReview]=useState(false);
      const [organizationStatus,setOrganizationStatus]=useState(null);
      const [organizationPollError,setOrganizationPollError]=useState(null);
      // Local to this settings view and scope. Never select a terminal historic
      // run as the present request merely because it is last in the ledger.
      const [organizationRequest,setOrganizationRequest]=useState(null);
      const flight=useRef(null),lastActive=useRef(null);
      const [revisions,setRevisions]=useState(null);
      const [addText, setAddText] = useState('');
      const [addKind, setAddKind] = useState('preference');
      const [instructionText, setInstructionText] = useState('');
      const [wipeText, setWipeText] = useState('');

      useEffect(() => {
        const controller = new AbortController();
        let live = true;
        setLoading(true);
        callHost('state', null, controller.signal).then((result) => {
          if (!live) return;
          if (result?.ok) {
            setState(result.value);
            setScope(current=>result.value.scopes.includes(current)?current:result.value.scopes[0]??'personal');
          } else {
            setError(result?.error?.message ?? '无法读取记忆状态。');
          }
        }).catch((cause) => {
          if (live && cause?.name !== 'AbortError') setError(cause?.message ?? String(cause));
        }).finally(() => {
          if (live) setLoading(false);
        });
        return () => { live = false; controller.abort(); };
      }, [callHost, reload]);

      const watchedId=organizationRequest?.scope===scope?organizationRequest.requestId:null;
      // Read the real durable phase. Reattach to a genuinely active host run
      // after reopening the settings page, but leave completed history folded.
      useEffect(()=>{
        const controller=new AbortController();let live=true,timer,wasActive=lastActive.current?.scope===scope&&lastActive.current.active;
        async function poll(){
          try{
            const response=await callHost('organization-status',{scope},controller.signal);
            if(!live)return;
            if(!response?.ok){
              setOrganizationPollError({scope,text:'无法读取整理运行状态，请刷新核对。'});
            }else{
              const value=response.value;
              const activeId=value.active?value.activeRequestId:null;
              const recent=(value.runs??[]).filter(r=>r.scope===scope);
              const attention=(value.attention??[]).filter(r=>r.scope===scope);
              const runs=[...new Map([...recent,...attention].map(r=>[r.requestId,r])).values()];
              let exactFailed=false;
              // The host's list is bounded to ten. An explicitly watched ID
              // (or a run newly admitted but not yet in the list) is not the
              // same as the last historic result.
              for(const requestId of new Set([watchedId,activeId].filter(Boolean))){
                if(runs.some(r=>r.requestId===requestId))continue;
                try{
                  const exact=await callHost('organization-status',{scope,requestId},controller.signal);
                  if(!live)return;
                  if(!exact?.ok){exactFailed=true;continue;}
                  const run=exact.value.runs?.find(r=>r.scope===scope&&r.requestId===requestId);
                  if(run)runs.push(run);
                }catch{if(!live)return;exactFailed=true;}
              }
              setOrganizationStatus({scope,active:value.active,activeRequestId:activeId,runs});
              setOrganizationPollError(exactFailed?{scope,text:'无法读取指定整理运行状态，请刷新核对。'}:null);
              setOrganizationRequest(previous=>{
                if(previous?.scope===scope){
                  const run=runs.find(r=>r.requestId===previous.requestId);
                  return run?{...previous,run:newerRun(previous.run,run)}:previous;
                }
                // Opening/reopening a page during an actual in-flight run is
                // the only automatic way to select a request for this view.
                if(activeId)return{scope,requestId:activeId,origin:'resumed',run:runs.find(r=>r.requestId===activeId)};
                return previous;
              });
              if(wasActive&&!value.active)setReload(v=>v+1);
              wasActive=value.active;
              lastActive.current={scope,active:wasActive};
            }
          }catch{if(live)setOrganizationPollError({scope,text:'整理状态连接中断，请刷新核对。'});}
          if(live&&(wasActive||flight.current?.scope===scope))timer=setTimeout(poll,550);
        }
        void poll();
        return()=>{live=false;clearTimeout(timer);controller.abort()};
      },[callHost,scope,reload,watchedId]);

      async function startOrganization(){
        if(flight.current||busy||!state?.model||organizationStatus?.scope!==scope||organizationStatus.active)return;
        const requestId=crypto.randomUUID();
        const request={scope,requestId,origin:'confirmed'};flight.current=request;
        setOrganizationRequest(request);setOrganizationPollError(null);setReview(false);setBusy('organize');
        const update=patch=>setOrganizationRequest(previous=>
          previous?.scope===scope&&previous.requestId===requestId?{...previous,...patch(previous)}:previous);
        try{
          const result=await callHost('action',{type:'organize',manual:true,scope,requestId,provider:state.model.provider,model:state.model.model});
          if(!result?.ok)update(()=>({error:result?.error?.message??'整理请求失败，请核对运行状态。',errorCode:result?.error?.code}));
          else if(result.value?.run){
            const run={...result.value.run,requestId};
            if(run.scope===scope)update(previous=>({run:newerRun(previous.run,run)}));
          }
        }catch{
          update(()=>({error:'整理请求连接中断；请查看运行状态，不能据此判断是否已经提交。不会自动重试。'}));
        }finally{
          // Keep the confirmed ID and its outcome visible on this page, even
          // after the transport finishes and the ledger is reloaded.
          flight.current=null;setBusy('');setRevisions(null);setReload(v=>v+1);
        }
      }

      function publishLocal(area,text,isError=false,viewScope=scope){
        setLocalFeedback(previous=>({...previous,[area]:{scope:viewScope,text,isError}}));
      }
      function stopCatalogs(){
        for(const request of catalogFlights.current.values())request.abort();
        catalogFlights.current.clear();
      }
      useEffect(()=>()=>stopCatalogs(),[scope]);
      async function loadCatalog(purpose){
        const previous=catalogFlights.current.get(purpose);
        previous?.abort();
        const request=new AbortController(),viewScope=scope;
        catalogFlights.current.set(purpose,request);
        setCatalogs(old=>({...old,[purpose]:{scope:viewScope,loading:true}}));
        try{
          const response=await callHost('session-catalog',{scope:viewScope,purpose,query:catalogQueries[purpose]??''},request.signal);
          if(request.signal.aborted||catalogFlights.current.get(purpose)!==request)return;
          if(response?.ok)setCatalogs(old=>({...old,[purpose]:{scope:viewScope,value:response.value}}));
          else setCatalogs(old=>({...old,[purpose]:{scope:viewScope,error:response?.error?.message??'读取会话列表失败。可以手动填写 ID。'}}));
        }catch{
          if(!request.signal.aborted&&catalogFlights.current.get(purpose)===request)setCatalogs(old=>({...old,[purpose]:{scope:viewScope,error:'读取会话列表失败。可以手动填写 ID。'}}));
        }finally{
          if(catalogFlights.current.get(purpose)===request)catalogFlights.current.delete(purpose);
        }
      }
      async function copySessionId(id,area){
        try{
          if(typeof navigator==='undefined'||!navigator.clipboard?.writeText)throw Error('clipboard unavailable');
          await navigator.clipboard.writeText(id);
          publishLocal(area,'已复制完整会话 ID。');
        }catch{publishLocal(area,'剪贴板不可用，可直接选中完整 ID 复制。');}
      }

      async function act(payload, after,area) {
        if (busy||flight.current) return;
        setBusy(payload.type);
        if(area)publishLocal(area,'');else{setError('');setNotice('');}
        try {
          const result = await callHost('action', payload);
          if (!result?.ok) {
            if(area)publishLocal(area,result?.error?.message??'操作失败。',true);
            else setError(result?.error?.message ?? '操作失败。');
            return;
          }
          if(area)publishLocal(area,result.value?.message??'已完成。');
          else setNotice(result.value?.message ?? '已完成。');
          setRevisions(null);
          if (after) after();
          setReload((value) => value + 1);
        } catch (cause) {
          if(area)publishLocal(area,'连接中断，请刷新核对操作结果。',true);
          else setError(cause?.message ?? String(cause));
        } finally {
          setBusy('');
        }
      }

      if (!state && loading) {
        return h('div', {className: 'vox-memory-page'}, h('style', null, CSS), h('p', {className: 'vox-memory-subtle'}, '正在读取 Vox Memory…'));
      }
      if (!state) {
        return h('div', {className: 'vox-memory-page'},
          h('style', null, CSS),
          h('div', {className: 'vox-memory-head'}, h('h1', null, '小紫记忆'), h('p', {className: 'vox-memory-subtle'}, '桌面伙伴能记住哪些事，由你在这里决定。')),
          h('div', {className: 'vox-memory-alert', role: 'alert'}, error || '无法读取记忆状态。'),
          h('div', {className: 'vox-memory-gap'}),
          h('button', {type: 'button', className: 'vox-memory-btn', onClick: () => setReload((v) => v + 1)}, '重试'));
      }

      const inactive=(state.inactive??[]).filter(r=>r.scope===scope);
      const records = state.records.filter((record) => record.scope === scope);
      const pending = state.candidates.filter((candidate) => candidate.scope === scope);
      const bindings=state.bindings.filter(binding=>binding.scope===scope);
      const grants=(state.grants??[]).filter(g=>g.scope===scope);
      const workspaces=state.workspaces??[];
      const labelFor=value=>scopeName(value,workspaces);
      const preview = state.previews[scope] ?? '';
      const orgState=organizationStatus?.scope===scope?organizationStatus:null;
      const currentRequest=organizationRequest?.scope===scope?organizationRequest:null;
      const orgRunning=orgState?.active===true||busy==='organize'&&currentRequest!==null;
      const disabled = busy !== ''||orgRunning;
      const scopeOptions=state.scopes.map(value=>h('option',{key:value,value,title:value},labelFor(value)));
      const catalogFor=purpose=>catalogs[purpose]?.scope===scope?catalogs[purpose]:null;
      const metaFor=(purpose,id)=>{
        const value=catalogFor(purpose)?.value;
        return [...(value?.items??[]),...(value?.related??[])].find(r=>r.id===id);
      };
      const bindingMeta=metaFor('binding',bindId.trim());
      const allTargets=[...new Set(['personal',...workspaces.map(w=>w.scope),scope])];
      const bindingTargets=bindingMeta?allTargets.filter(value=>value==='personal'||bindingMeta.workspaceId&&value==='workspace:'+encodeURIComponent(bindingMeta.workspaceId)):allTargets;
      const selectedTarget=bindingTargets.includes(bindValue)?bindValue:'personal';
      const localView=area=>{
        const feedback=localFeedback[area];
        return feedback?.scope===scope&&feedback.text?h('p',{className:feedback.isError?'vox-memory-alert':'vox-memory-notice',role:feedback.isError?'alert':'status'},feedback.text):null;
      };
      const workspaceText=(id,title)=>id?(title?'工作区 · '+title:labelFor('workspace:'+encodeURIComponent(id))):'未归属工作区';
      function sessionIdView(id,area){
        return h('div',{className:'vox-memory-row'},
          h('code',{className:'vox-memory-mono',style:{userSelect:'text'},title:id},id),
          h('button',{type:'button',className:'vox-memory-btn',onClick:()=>copySessionId(id,area)},'复制 ID'));
      }
      function picker(purpose){
        const catalog=catalogFor(purpose),result=catalog?.value,isHistory=purpose==='history';
        return h('details',{className:'vox-memory-notice'},
          h('summary',null,isHistory?'从宿主普通会话列表选择':'从已登记的小紫会话列表选择'),
          h('p',{className:'vox-memory-help'},'仅读取原生会话列表元数据（标题、ID、模式、归档和工作区），不检索聊天正文；选择不会自动授权或绑定。'),
          h('div',{className:'vox-memory-row'},
            h('input',{className:'vox-memory-input','aria-label':isHistory?'筛选普通 DSH 会话':'筛选小紫会话',placeholder:'按标题、完整 ID、工作区筛选',maxLength:160,value:catalogQueries[purpose]??'',disabled,onChange:e=>setCatalogQueries(q=>({...q,[purpose]:e.target.value}))}),
            h('button',{type:'button',className:'vox-memory-btn',disabled:disabled||catalog?.loading===true,onClick:()=>loadCatalog(purpose)},catalog?.loading?'读取会话列表中…':isHistory?'查找普通 DSH 会话':'查找小紫会话')),
          catalog?.error?h('p',{className:'vox-memory-alert',role:'alert'},catalog.error):null,
          result?h('p',{className:'vox-memory-help'},'找到 '+result.total+' 项，显示 '+result.items.length+' 项。'+(result.total>result.items.length?'请用完整 ID 或标题进一步筛选。':'')):null,
          result?.items?.map(row=>h('div',{key:row.id,className:'vox-memory-item'},
            h('div',{className:'vox-memory-row'},h('strong',null,row.title??'未命名会话'),
              h('span',{className:'vox-memory-badge'},roleName(row.role)),
              h('span',{className:'vox-memory-badge'},row.archived?'已归档':row.running?'正在运行':row.agentAvailable?'已打开':'未打开 / 已保存'),
              !isHistory&&row.blank?h('span',{className:'vox-memory-badge'},'空白'):null,
              !isHistory&&state.bindings.some(b=>b.sessionId===row.id)?h('span',{className:'vox-memory-badge'},(()=>{const b=state.bindings.find(b=>b.sessionId===row.id);return bindingName(b.source)+' · '+labelFor(b.scope)})()):null,
              isHistory&&grants.some(g=>g.sourceId===row.id)?h('span',{className:'vox-memory-badge'},'已保存授权'):null),
            h('p',{className:'vox-memory-help'},workspaceText(row.workspaceId,row.workspaceTitle)+' · '+row.reason),
            sessionIdView(row.id,purpose),
            h('button',{type:'button',className:'vox-memory-btn vox-memory-btn-primary',disabled:disabled||!row.selectable,
              onClick:()=>{if(isHistory)setSourceId(row.id);else{setBindId(row.id);setBindValue(row.workspaceId&&scope==='workspace:'+encodeURIComponent(row.workspaceId)?scope:'personal');}publishLocal(purpose,'已选择会话 ID，尚未执行。');}},
              isHistory?'选择此历史会话':'选择此小紫会话'))));
      }
      function grantView(g){
        const info=(state.grantAvailability??[]).find(v=>v.scope===scope&&v.sourceId===g.sourceId),meta=metaFor('history',g.sourceId);
        return h('div',{className:'vox-memory-item',key:g.sourceId},
          h('div',{className:'vox-memory-row'},h('strong',null,meta?.title??'普通历史来源'),
            h('span',{className:'vox-memory-badge'},'手动授权'),
            info?.archived===true?h('span',{className:'vox-memory-badge'},'已归档'):null),
          sessionIdView(g.sourceId,'history'),
          h('p',{className:'vox-memory-help'},'授权时所属 '+workspaceText(g.workspace,info?.workspaceTitle)+' · 授权于 '+dateOf(g.grantedAt)),
          info?.workspaceMatches===false?h('p',{className:'vox-memory-help'},'与原授权工作区不一致；读取时会拒绝，授权记录仍可撤销。'):null,
          h('button',{type:'button',className:'vox-memory-btn',disabled,onClick:()=>act({type:'revoke-history',scope,sourceId:g.sourceId},null,'history')},'撤销授权'));
      }
      function bindingView(b){
        const m=(state.bindingAvailability??[]).find(v=>v.sessionId===b.sessionId),meta=metaFor('binding',b.sessionId);
        const status=m?.archived===true?'已归档，保留绑定':m?.scopeMatches===false?'工作区不一致，不能读取该作用域':m?.mode==='live-xiaozi'?'已打开的有效小紫':m?.mode==='live-other'?'当前为普通 / 其他模式，不授予记忆访问':'未打开、已关闭或不可用，保留绑定';
        return h('div',{className:'vox-memory-item',key:b.sessionId},
          h('div',{className:'vox-memory-row'},h('strong',null,meta?.title??'小紫会话绑定'),
            h('span',{className:'vox-memory-badge'},bindingName(b.source))),
          sessionIdView(b.sessionId,'binding'),
          h('p',{className:'vox-memory-help'},status+' · 创建 '+dateOf(b.createdAt)+' · 更新 '+dateOf(b.updatedAt)));
      }

      const currentRun=currentRequest?newerRun(currentRequest.run,orgState?.runs?.find(r=>r.requestId===currentRequest.requestId)):null;
      const otherActiveId=orgState?.activeRequestId&&orgState.activeRequestId!==currentRequest?.requestId?orgState.activeRequestId:null;
      const otherActive=orgState?.runs?.find(r=>r.requestId===otherActiveId);
      const runsById=new Map((orgState?.runs??[]).map(r=>[r.requestId,r]));
      if(currentRun)runsById.set(currentRun.requestId,currentRun);
      const recent=[...runsById.values()].sort((a,b)=>b.startedAt-a.startedAt||b.updatedAt-a.updatedAt||b.requestId.localeCompare(a.requestId));
      const attention=recent.filter(r=>r.requestId!==currentRun?.requestId&&r.requestId!==otherActiveId&&needsVerification(r));
      const history=recent.filter(r=>!activePhases.has(r.phase)).slice(0,10);
      // Dismiss only a settled result in this view, not the durable ledger.
      // An active or genuinely unconfirmed commit/receipt must remain visible.
      const dismissibleCurrent=currentRun&&!activePhases.has(currentRun.phase)&&!needsVerification(currentRun)&&!orgRunning;
      const dismissibleRejection=!currentRun&&!orgRunning&&currentRequest?.error&&['INVALID_INPUT','INVALID_SCOPE','MANUAL_ONLY','FORBIDDEN','ALREADY_REQUESTED','UNAVAILABLE'].includes(currentRequest.errorCode);
      function dismissCurrent(){
        if(!dismissibleCurrent&&!dismissibleRejection)return;
        if(currentRun)setOrganizationStatus(previous=>{
          const byId=new Map((previous?.scope===scope?previous.runs??[]:[]).map(r=>[r.requestId,r]));
          byId.set(currentRun.requestId,newerRun(byId.get(currentRun.requestId),currentRun));
          return {scope,active:false,activeRequestId:null,runs:[...byId.values()]};
        });
        setOrganizationRequest(null);
      }
      function runView(run,mode){
        const live=mode==='current'||mode==='active';
        const alarming=run.phase==='failed'||run.phase==='unknown'||run.phase==='interrupted';
        const prefix=mode==='history'?'历史 · ':mode==='attention'?'既往待核对 · ':mode==='active'||currentRequest?.origin==='resumed'?'已开始的整理 · ':'本次整理 · ';
        return h('div',{key:mode+':'+run.requestId,className:live&&alarming?'vox-memory-alert':'vox-memory-notice',...(live?{role:alarming?'alert':'status'}:{})},
          h('div',{className:'vox-memory-row vox-memory-toolbar'},
            h('strong',null,prefix+(phaseLabel[run.phase]??'整理状态')),
            mode==='current'&&dismissibleCurrent?h('button',{type:'button',className:'vox-memory-btn','aria-label':'关闭本次整理结果',onClick:dismissCurrent},'× 关闭'):null),
          h('p',null,run.diagnostic),
          h('p',{className:'vox-memory-help'},'开始：'+dateOf(run.startedAt)+' · 状态更新：'+dateOf(run.updatedAt)+(run.finishedAt?(run.phase==='committed'?' · 持久提交：':' · 结束：')+dateOf(run.finishedAt):'')),
          run.changed!==null&&run.changed!==undefined?h('p',null,'更新 '+run.changed+' 条记忆 · '+(run.unresolved?.length??0)+' 组未决冲突'+(run.changed===0?' · 没有安全变更':'')):null,
          run.code?h('p',{className:'vox-memory-mono'},'诊断码：'+run.code+(run.failedPhase?' · 停止阶段：'+phaseLabel[run.failedPhase]:'')):null,
          ...(run.unresolved??[]).map((c,i)=>h('div',{key:i},
            h('p',null,c.reason),...c.ids.map(id=>h('p',{key:id,className:'vox-memory-help'},(state.records.find(r=>r.id===id&&r.scope===scope)?.text??id))))));
      }
      const currentUnfinished=!currentRun||activePhases.has(currentRun.phase);
      const organizationFeedback=[
        organizationPollError?.scope===scope?h('p',{key:'status-error',className:'vox-memory-alert',role:'alert'},organizationPollError.text):null,
        currentRequest?.error&&currentUnfinished?h('div',{key:'request-error',className:'vox-memory-alert vox-memory-row vox-memory-toolbar',role:'alert'},
          h('span',null,'本次整理：'+currentRequest.error),dismissibleRejection?h('button',{type:'button',className:'vox-memory-btn','aria-label':'关闭本次整理结果',onClick:dismissCurrent},'× 关闭'):null):null,
        currentRequest&&!currentRun&&!currentRequest.error?h('p',{key:'request',role:'status'},currentRequest.origin==='resumed'?'宿主有正在进行的整理，正在读取运行阶段…':'已提交确认，正在等待宿主记录准备阶段…'):null,
        currentRun?runView(currentRun,'current'):null,
        otherActiveId?(otherActive?runView(otherActive,'active'):h('p',{key:'active',role:'status'},'宿主有另一项整理正在进行，正在读取运行阶段…')):null,
        attention.length?h('div',{key:'attention',className:'vox-memory-notice',role:'status'},
          h('strong',null,'既往整理待核对（不是本次请求）'),
          ...attention.map(r=>runView(r,'attention'))):null,
        history.length?h('details',{key:'runs',style:{marginTop:'12px'}},
          h('summary',null,'最近整理记录（'+history.length+'）'),
          ...history.map(r=>runView(r,'history'))):null,
        h('button',{key:'refresh',type:'button',className:'vox-memory-btn',onClick:()=>setReload(v=>v+1)},'刷新整理状态'),
      ];

      const recordView = (record) => {
        const expected={scope:record.scope,revision:record.revision};
        const isEditing = editing?.id === record.id;
        const isDeleting = deleting === record.id;
        return h('div', {key: record.id, className: 'vox-memory-item'},
          h('div', {className: 'vox-memory-row'},
            h('span', {className: 'vox-memory-badge'}, kindName(record.kind)),
            h('span', {className: 'vox-memory-badge'}, `第 ${record.revision} 版`),
            h('span', {className: 'vox-memory-mono'}, record.id),
            h('span', {className: 'vox-memory-help'}, (record.state==='active'?'生效':'已撤回')+' · 有效：'+dateOf(record.validFrom)+' 至 '+(record.validTo===null?'当前':dateOf(record.validTo))+' · 记录：'+dateOf(record.createdAt)+' · 更新：'+dateOf(record.updatedAt))),
          h('p', {className: 'vox-memory-text'}, record.text),
          h('div', {className: 'vox-memory-help'}, sourceLine(record.source,record.candidateId)),
          h(SourceDetails, {source: record.source}),
          h('button',{type:'button',className:'vox-memory-btn',disabled,onClick:async()=>{try{const res=await callHost('history',{id:record.id,scope});if(res?.ok)setRevisions({id:record.id,rows:res.value});else setError(res?.error?.message??'读取版本失败')}catch{setError('读取版本失败')}}},'查看版本和依据'),
          revisions?.id===record.id?h('details',{open:true},h('summary',null,'修订历史'),...revisions.rows.map(r=>h('p',{key:r.revision},'v'+r.revision+' · '+r.text+' · '+sourceLine(r.source,r.candidateId)+' · '+(r.source.quote??'')+(r.source.evidenceRefs||r.source.evidence?' · 关联版本 '+JSON.stringify(r.source.evidenceRefs??r.source.evidence):'')))):null,
          isEditing
            ? h('div', {className: 'vox-memory-editor'},
              h('textarea', {
                className: 'vox-memory-textarea',
                'aria-label': '纠正后的记忆原文',
                disabled,
                maxLength: 2000,
                value: editing.text,
                onChange: (event) => setEditing({id: record.id, revision:editing?.revision??record.revision, text: event.target.value}),
              }),
              h('div', {className: 'vox-memory-row'},
                h('button', {
                  type: 'button', className: 'vox-memory-btn vox-memory-btn-primary', disabled: disabled || !editing.text.trim(),
                  onClick: () => act({type: 'correct', id: record.id, expected:{scope,revision:editing.revision}, text: editing.text}, () => setEditing(null)),
                }, busy === 'correct' ? '保存中…' : '保存纠正'),
                h('button', {type: 'button', className: 'vox-memory-btn', disabled, onClick: () => setEditing(null)}, '取消')))
            : isDeleting
              ? h('div', {className: 'vox-memory-alert'},
                h('p', null, '永久删除会移除这条记忆的原文、全部修订和相关候选，且不能撤销。DSH 的原始会话不会被改写。'),
                h('div', {className: 'vox-memory-row'},
                  h('button', {
                    type: 'button', className: 'vox-memory-btn vox-memory-btn-danger', disabled,
                    onClick: () => act({type: 'forget', expected, id: record.id}, () => setDeleting(null)),
                  }, busy === 'forget' ? '删除中…' : '确认永久删除'),
                  h('button', {type: 'button', className: 'vox-memory-btn', disabled, onClick: () => setDeleting(null)}, '取消')))
              : h('div', {className: 'vox-memory-row'},
                h('button', {type: 'button', className: 'vox-memory-btn', disabled:disabled||record.state!=='active', onClick: () => { setDeleting(null); setEditing({id: record.id, revision:record.revision, text: record.text}); }}, '纠正'),
                h('button', {type: 'button', className: 'vox-memory-btn', disabled:disabled||record.state!=='active', onClick: () => act({type: 'retract', expected, id: record.id})}, '撤回'),
                h('button', {type: 'button', className: 'vox-memory-btn vox-memory-btn-danger', disabled, onClick: () => { setEditing(null); setDeleting(record.id); }}, '永久删除')));
      };

      return h('div', {className: 'vox-memory-page'},
        h('style', null, CSS),
        h('header', {className: 'vox-memory-head'},
          h('span', {className: 'vox-memory-kicker'}, 'VOX MEMORY'),
          h('h1', null, '小紫记忆'),
          h('p', {className: 'vox-memory-subtle'}, '这里是你允许小紫长期记住的资料。事实、偏好和显式指令分开保存；未确认的模型提案不会生效。')),
        error ? h('div', {className: 'vox-memory-alert', role: 'alert'}, error) : null,
        notice ? h('div', {className: 'vox-memory-notice', role: 'status'}, notice) : null,
        h('section', {className: 'vox-memory-card'},
          h('div', {className: 'vox-memory-row vox-memory-toolbar'},
            h('label', {htmlFor: 'vox-memory-scope-select'}, '查看作用域',
              h('select', {
                id: 'vox-memory-scope-select', className: 'vox-memory-select', value: scope,disabled,
                onChange: (event) => {
                  const next=event.target.value;stopCatalogs();setCatalogs({});setCatalogQueries({history:'',binding:''});setLocalFeedback({});
                  setScope(next);setBindId('');setBindValue(next);setReview(false);setOrganizationRequest(null);setOrganizationPollError(null);setRevisions(null);setSourceId('');setEditing(null);setDeleting(null);setWipeText('');
                },
              }, scopeOptions)),
            h('button', {type: 'button', className: 'vox-memory-btn', disabled: loading, onClick: () => setReload((v) => v + 1)}, loading ? '刷新中…' : '刷新')),
          h('div', {className: 'vox-memory-stats'},
            h('span', null, `${records.length} 条生效记忆`),
            h('span', null, `${pending.length} 条待确认提案`),
            h('span', null, `${bindings.length} 个小紫会话绑定`),
            h('span',null,`${grants.length} 个普通历史授权`)),
          h('details', {style: {marginTop: '12px'}},
            h('summary', {className: 'vox-memory-help'}, '下一次会带入上下文的原文'),
            preview
              ? h('pre', {className: 'vox-memory-preview'}, preview)
              : h('p', {className: 'vox-memory-help'}, '这个作用域目前不会向模型加入任何记忆。'))),
        h('section',{className:'vox-memory-card'},
          h('h2',null,'手动整理记忆'),h('p',null,'仅整理当前作用域的事实和偏好，不读取聊天记录。不会自动整理。'),
          review?h('div',{className:'vox-memory-notice'},h('p',null,'将把 '+records.filter(r=>r.kind!=='instruction').length+' 条有效事实和偏好发送给 '+(state.model?.provider??'')+' / '+(state.model?.model??'')+'。若为云模型，文本会离开本机。仅调用一次，校验后执行。'),
            h('button',{type:'button',className:'vox-memory-btn',disabled:disabled||!orgState,onClick:startOrganization},'确认调用一次并整理'),
            h('button',{type:'button',className:'vox-memory-btn',disabled,onClick:()=>setReview(false)},'取消')):
            h('button',{type:'button',className:'vox-memory-btn',disabled:disabled||!orgState||!state.model||!records.some(r=>r.kind!=='instruction'),onClick:()=>setReview(true)},orgRunning?'整理进行中…':'去重 / 去矛盾'),
          ...organizationFeedback),
        h('section',{className:'vox-memory-card'},
          h('h2',null,'普通 DSH 历史访问授权'),
          h('p',null,'当前作用域：'+labelFor(scope)+'。这不是长期记忆，也不是小紫会话绑定。你明确回顾时才读取逐个授权的普通 DSH 历史；不会自动学习。'),
          h('p',{className:'vox-memory-help'},'只能授权独立普通会话，小紫、子会话、私有或跨当前工作区的来源会被拒绝。归档普通来源仍须有授权及原工作区校验；删除会话不会替你撤销授权。个人作用域可逐个授权不同工作区的来源；有工作区的小紫仍只能回顾同一原工作区匹配的来源。'),
          picker('history'),
          h('label',{htmlFor:'vox-history-id'},'普通 DSH 会话 ID（也可手动填写）'),
          h('input',{id:'vox-history-id',className:'vox-memory-input',autoComplete:'off',value:sourceId,disabled,onChange:e=>{setSourceId(e.target.value);publishLocal('history','');},placeholder:'从 DSH 复制完整会话 ID'}),
          h('button',{type:'button',className:'vox-memory-btn vox-memory-btn-primary',disabled:disabled||!sourceId.trim(),onClick:()=>act({type:'grant-history',scope,sourceId:sourceId.trim()},()=>setSourceId(''),'history')},'授权该会话'),
          localView('history'),
          h('h3',null,'当前作用域已保存的普通历史授权（'+grants.length+'）'),
          grants.length?grants.map(grantView):h('p',{className:'vox-memory-help'},'尚无授权。普通历史默认不会被小紫读取。'),
          h('p',{className:'vox-memory-help'},'撤销只阻止今后回顾，不删除原生会话、记忆或已经显示的引文。')),

        inactive.length?h('details',{className:'vox-memory-card'},h('summary',null,'已撤回的记忆（'+inactive.length+'）'),inactive.map(recordView)):null,
        pending.length
          ? h('section', {className: 'vox-memory-card'},
            h('h2', null, '等待你确认'),
            h('p', {className: 'vox-memory-subtle'}, '这些是模型在你明确要求时提出的写法，目前还没进入上下文。确认或拒绝不会调用模型。'),
            h('div', {className: 'vox-memory-list'}, pending.map((candidate) =>
              h('div', {key: candidate.id, className: 'vox-memory-item'},
                h('div', {className: 'vox-memory-row'},
                  h('span', {className: 'vox-memory-badge'}, kindName(candidate.kind)),
                  h('span', {className: 'vox-memory-badge'}, candidate.targetId ? '纠正现有记忆' : '新记忆'),
                  h('span', {className: 'vox-memory-mono'}, `候选 ${shortId(candidate.id)}`)),
                h('p', {className: 'vox-memory-text'}, candidate.text),
                h('div', {className: 'vox-memory-help'}, sourceLine(candidate.source)),
                h(SourceDetails, {source: candidate.source}),
                h('div', {className: 'vox-memory-row'},
                  h('button', {
                    type: 'button', className: 'vox-memory-btn vox-memory-btn-primary', disabled,
                    onClick: () => act({type: 'confirm', scope, id: candidate.id}),
                  }, busy === 'confirm' ? '确认中…' : '确认写入'),
                  h('button', {
                    type: 'button', className: 'vox-memory-btn', disabled,
                    onClick: () => act({type: 'reject', scope, id: candidate.id}),
                  }, '拒绝'))))))
          : null,
        h('section', {className: 'vox-memory-card'},
          h('h2', null, '已生效的记忆'),
          h('p', {className: 'vox-memory-subtle'}, '纠正是替换这条记忆并保留旧版本；撤回会停止使用但保留历史；永久删除不可撤销。'),
          records.length
            ? h('div', {className: 'vox-memory-list'}, records.map(recordView))
            : h('p', {className: 'vox-memory-subtle'}, '这个作用域还没有记忆。你可以在对话里说“记住：……”，或在下面手动添加。')),
        h('section', {className: 'vox-memory-card'},
          h('h2', null, '添加记忆'),
          h('p', {className: 'vox-memory-help'}, '内容按原样保存，并在下一轮对话开始生效。不要把口令或密钥写进长期记忆。'),
          h('label', {htmlFor: 'vox-memory-add-text'}, h('h3', null, '事实或偏好')),
          h('textarea', {
            id: 'vox-memory-add-text', className: 'vox-memory-textarea', maxLength: 2000,
            placeholder: '例如：我不吃香菜', value: addText, disabled,
            onChange: (event) => setAddText(event.target.value),
          }),
          h('div', {className: 'vox-memory-row', style: {marginTop: '8px'}},
            h('label', {className: 'vox-memory-help'}, '类型 ',
              h('select', {className: 'vox-memory-select', value: addKind, disabled, onChange: (event) => setAddKind(event.target.value)},
                h('option', {value: 'preference'}, '偏好'), h('option', {value: 'fact'}, '事实'))),
            h('button', {
              type: 'button', className: 'vox-memory-btn vox-memory-btn-primary', disabled: disabled || !addText.trim(),
              onClick: () => act({type: 'add', scope, text: addText, kind: addKind}, () => setAddText('')),
            }, busy === 'add' ? '保存中…' : '写入')),
          h('label', {htmlFor: 'vox-memory-instruction-text'}, h('h3', null, '显式指令')),
          h('p', {className: 'vox-memory-help'}, '这里写的是你希望小紫以后如何回应的要求，不是对用户的描述。它只在你的明确操作下创建。'),
          h('textarea', {
            id: 'vox-memory-instruction-text', className: 'vox-memory-textarea', maxLength: 2000,
            placeholder: '例如：回答尽量简短', value: instructionText, disabled,
            onChange: (event) => setInstructionText(event.target.value),
          }),
          h('div', {className: 'vox-memory-gap'}),
          h('button', {
            type: 'button', className: 'vox-memory-btn vox-memory-btn-primary', disabled: disabled || !instructionText.trim(),
            onClick: () => act({type: 'instruction', scope, text: instructionText}, () => setInstructionText('')),
          }, busy === 'instruction' ? '保存中…' : '保存显式指令')),
        h('section',{className:'vox-memory-card'},
          h('h2',null,'小紫会话作用域绑定'),
          h('p',null,'这是小紫会话使用哪一组长期记忆的设置，不是普通历史授权，也不表示这里显示的会话都能读取全部历史。'),
          h('p',{className:'vox-memory-help'},'小紫首次启用时自动默认绑定个人。只有已打开、没有聊天上下文的空白小紫才可切换到个人或自己的工作区；已有对话不能换域。原生会话和记忆不会被复制。'),
          picker('binding'),
          h('label',{htmlFor:'vox-bind-id'},'小紫会话 ID（也可手动填写）'),
          h('input',{id:'vox-bind-id',className:'vox-memory-input',autoComplete:'off',value:bindId,disabled,onChange:e=>{setBindId(e.target.value);publishLocal('binding','');}}),
          h('label',{htmlFor:'vox-bind-target'},'目标记忆作用域 '),
          h('select',{id:'vox-bind-target',className:'vox-memory-select',value:selectedTarget,disabled,onChange:e=>setBindValue(e.target.value)},
            ...bindingTargets.map(value=>h('option',{key:value,value,title:value},labelFor(value)))),
          h('button',{type:'button',className:'vox-memory-btn vox-memory-btn-primary',disabled:disabled||!bindId.trim()||!selectedTarget,onClick:()=>act({type:'bind-session',sessionId:bindId.trim(),scope:selectedTarget},()=>setBindId(''),'binding')},'绑定空白小紫会话'),
          localView('binding'),
          h('h3',null,'当前作用域：'+labelFor(scope)),
          ...['preset','user','legacy'].map(type=>{
            const rows=bindings.filter(b=>type==='legacy'?!['preset','user'].includes(b.source):b.source===type);
            return h('div',{key:type},h('h3',null,bindingName(type)+'（'+rows.length+'）'),
              rows.length?rows.map(bindingView):h('p',{className:'vox-memory-help'},'无'));
          }),
          h('p',{className:'vox-memory-help'},'归档、清除记忆或原生会话不再可用时，已有绑定记录仍保留；普通模式的旧绑定不会授予记忆访问。')),
        h('details', {className: 'vox-memory-card vox-memory-danger'},
          h('summary', null, '永久删除当前作用域的记忆'),
          h('p',null,'将永久删除：'+labelFor(scope)+'（'+scope+'）'),
          h('ul',{className:'vox-memory-help'},
            h('li',null,records.length+' 条生效记忆 + '+inactive.length+' 条已撤回 / 失效记忆，以及它们的全部修订。'),
            h('li',null,(state.wipeCounts?.[scope]?.candidates??pending.length)+' 条候选（含历史候选）及 '+(state.wipeCounts?.[scope]?.writes??'所有')+' 条记忆写入副本；排队未处理的该作用域记忆也会清除。'),
            h('li',null,'保留 '+bindings.length+' 个小紫会话绑定、'+grants.length+' 个普通历史授权、DSH 原生会话，以及其他作用域的全部记忆。'),
            h('li',null,'保留整理运行的安全状态账本和无原文的防重复标记。将来新的小紫会话陈述仍可学习。')),
          h('p',{className:'vox-memory-help'},'计数为最近刷新时的状态，确认后永久删除该作用域中的全部记忆。不是删除聊天记录或撤销普通历史授权。'),
          h('label', {htmlFor: 'vox-memory-wipe-confirm', className: 'vox-memory-help'}, '输入 DELETE 以确认'),
          h('input', {
            id: 'vox-memory-wipe-confirm', className: 'vox-memory-input', autoComplete: 'off',
            value: wipeText, disabled, onChange: (event) => setWipeText(event.target.value),
          }),
          h('div', {className: 'vox-memory-gap'}),
          h('button', {
            type: 'button', className: 'vox-memory-btn vox-memory-btn-danger', disabled: disabled || wipeText !== 'DELETE',
            onClick: () => act({type: 'wipe', scope, confirmText: wipeText}, () => setWipeText(''),'wipe'),
          }, busy === 'wipe' ? '删除中…' : '永久删除当前作用域的记忆'),
          localView('wipe')));
    }

    function label() {
      return typeof navigator !== 'undefined' && /^zh\b/i.test(navigator.language ?? '') ? '小紫记忆' : 'Vox Memory';
    }

    return {
      inject: ['slots', 'connection'],
      apply(ctx) {
        const callHost = (endpoint, payload, signal) => ctx.connection.rpc.call(
          '/vox-memory', endpoint, payload ?? null, signal ?? new AbortController().signal,
        );
        function Section() {
          return h(MemorySettings, {callHost});
        }
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'vox-memory', order: 30, label,
        }, Section));
      },
    };
  },
});