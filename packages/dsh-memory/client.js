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

    const chatToolNames=['vox_memory_search','vox_history_search'];
    const chatToolsLabels={disabled:'未开启',enabled:'已配置',partial:'部分已配置',pending:'变更待确认', 'needs-recovery':'需要恢复 / 核对',unavailable:'当前宿主不可用'};
    function relevantChatTools(values){return Array.isArray(values)?chatToolNames.filter(name=>values.includes(name)):[]}
    function MemorySettings({callHost,subscribe,stamp}) {
      const [state, setState] = useState(null);
      const [loading, setLoading] = useState(true);
      const [reload, setReload] = useState(0);
      const [error, setError] = useState('');
      const [notice, setNotice] = useState('');
      // The host's unified owner key is internal, not a workspace choice.
      const scope='personal';
      const [busy, setBusy] = useState('');
      const [editing, setEditing] = useState(null);
      const [deleting, setDeleting] = useState(null);
      const [sourceId,setSourceId]=useState('');
      const [catalogs,setCatalogs]=useState({}),[catalogQueries,setCatalogQueries]=useState({history:''});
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
      const [historyOpen,setHistoryOpen]=useState(true),[recordsOpen,setRecordsOpen]=useState(true);
      const [chatTools,setChatTools]=useState(null),[chatToolsLoading,setChatToolsLoading]=useState(true);
      const [chatToolsFeedback,setChatToolsFeedback]=useState(null),[chatToolsReadError,setChatToolsReadError]=useState('');
      const [chatToolsReview,setChatToolsReview]=useState(null),[chatToolsBusy,setChatToolsBusy]=useState(false);
      const [chatToolsReload,setChatToolsReload]=useState(0),chatToolsFlight=useRef(null),chatToolsConsent=useRef(null);
      useEffect(()=>subscribe?.(()=>setReload(v=>v+1)),[subscribe]);
      // A saved config is not evidence that a particular live Agent has reloaded.
      // Only a successful action in this mounted view can prompt for a restart.
      useEffect(()=>{
        if(!chatToolsFeedback||chatToolsFeedback.error)return;
        const timer=setTimeout(()=>setChatToolsFeedback(null),5000);
        return()=>clearTimeout(timer);
      },[chatToolsFeedback]);

      useEffect(()=>{
        const controller=new AbortController();let live=true;
        setChatToolsLoading(true);setChatToolsReadError('');
        callHost('chat-tools-status',null,controller.signal).then(result=>{
          if(!live)return;
          if(result?.ok&&result.value){setChatTools(result.value)}
          else{setChatTools(null);setChatToolsReadError('无法读取原生对话模式配置，请核对当前宿主支持情况。')}
          // A refreshed revision invalidates a previous approval, even if no
          // action has been attempted by this view.
          if(chatToolsConsent.current&&result?.value?.revision!==chatToolsConsent.current.revision){
            chatToolsConsent.current=null;setChatToolsReview(null);
          }
        }).catch(()=>{
          if(live){setChatTools(null);setChatToolsReadError('读取配置连接中断，请刷新核对。');chatToolsConsent.current=null;setChatToolsReview(null);}
        }).finally(()=>{if(live)setChatToolsLoading(false)});
        return()=>{live=false;controller.abort()};
      },[callHost,reload,chatToolsReload]);

      function cancelChatToolsReview(){chatToolsConsent.current=null;setChatToolsReview(null)}
      function reviewChatTools(enabled){
        if(chatToolsFlight.current||chatToolsLoading||!chatTools?.available||typeof chatTools.revision!=='string'||
          relevantChatTools(chatTools.uncertain).length||!(enabled?chatTools.canEnable:chatTools.canRestore))return;
        const allowed=relevantChatTools(chatTools.allowed),owned=relevantChatTools(chatTools.owned);
        const names=enabled?chatToolNames.filter(name=>!allowed.includes(name)):owned.filter(name=>allowed.includes(name));
        const review={enabled,revision:chatTools.revision,names};
        chatToolsConsent.current=review;setChatToolsReview(review);setChatToolsFeedback(null);
      }
      async function configureChatTools(){
        const review=chatToolsConsent.current;
        if(chatToolsFlight.current||!review||chatToolsLoading||chatTools?.revision!==review.revision||
           !chatTools?.available||relevantChatTools(chatTools.uncertain).length||!(review.enabled?chatTools.canEnable:chatTools.canRestore))return;
        chatToolsFlight.current=review;cancelChatToolsReview();setChatToolsBusy(true);setChatToolsFeedback(null);
        try{
          const result=await callHost('action',{type:'configure-chat-tools',enabled:review.enabled,expectedRevision:review.revision,confirm:true});
          if(!result?.ok){
            setChatToolsFeedback({error:true,text:'配置未获成功确认；可能已有其他变更或需恢复。请核对刷新后的状态，再决定是否重新确认。不会自动重试。'});
          }else{
            setChatToolsFeedback({error:false,text:'配置已保存。需要重启宿主或新建原生 Agent 才能验证变更生效。'});
          }
        }catch{
          setChatToolsFeedback({error:true,text:'配置请求连接中断；不能据此判断是否已写入。请核对刷新后的状态。不会自动重试。'});
        }finally{
          chatToolsFlight.current=null;setChatToolsBusy(false);setChatToolsReload(v=>v+1);
        }
      }

      useEffect(() => {
        const controller = new AbortController();
        let live = true;
        setLoading(true);
        callHost('state', null, controller.signal).then((result) => {
          if (!live) return;
          if (result?.ok) {
            setState(result.value);
          } else {
            setError(result?.error?.message ?? '无法读取记忆状态。');
          }
        }).catch((cause) => {
          if (live && cause?.name !== 'AbortError') setError(cause?.message ?? String(cause));
        }).finally(() => {
          if (live) setLoading(false);
        });
        return () => { live = false; controller.abort(); };
      }, [callHost, reload, stamp]);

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
          const result=await callHost('action',{type:'organize',manual:true,scopeContract:6,scope,requestId,provider:state.model.provider,model:state.model.model});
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
      const catalogFor=purpose=>catalogs[purpose]?.scope===scope?catalogs[purpose]:null;
      const metaFor=(purpose,id)=>{
        const value=catalogFor(purpose)?.value;
        return [...(value?.items??[]),...(value?.related??[])].find(r=>r.id===id);
      };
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
      function historyPicker(){
        const purpose='history',catalog=catalogFor(purpose),result=catalog?.value;
        return h('details',{className:'vox-memory-notice'},
          h('summary',null,'从宿主会话列表选择'),
          h('p',{className:'vox-memory-help'},'这里只显示会话信息，不检索聊天正文。选择后，点“授权该会话”才会开启检索。'),
          h('div',{className:'vox-memory-row'},
            h('input',{className:'vox-memory-input','aria-label':'筛选 DSH 会话',placeholder:'按标题、完整 ID、工作区筛选',maxLength:160,value:catalogQueries.history,disabled,onChange:e=>setCatalogQueries({history:e.target.value})}),
            h('button',{type:'button',className:'vox-memory-btn',disabled:disabled||catalog?.loading===true,onClick:()=>loadCatalog(purpose)},catalog?.loading?'读取会话列表中…':'查找 DSH 会话')),
          catalog?.error?h('p',{className:'vox-memory-alert',role:'alert'},catalog.error):null,
          result?h('p',{className:'vox-memory-help'},'找到 '+result.total+' 项，显示 '+result.items.length+' 项。'+(result.total>result.items.length?'请用完整 ID 或标题进一步筛选。':'')):null,
          result?.items?.map(row=>h('div',{key:row.id,className:'vox-memory-item'},
            h('div',{className:'vox-memory-row'},h('strong',null,row.title??'未命名会话'),
              h('span',{className:'vox-memory-badge'},roleName(row.role)),
              h('span',{className:'vox-memory-badge'},row.archived?'已归档':row.running?'正在运行':row.agentAvailable?'已打开':'未打开 / 已保存'),
              grants.some(g=>g.sourceId===row.id)?h('span',{className:'vox-memory-badge'},'已保存授权'):null),
            h('p',{className:'vox-memory-help'},workspaceText(row.workspaceId,row.workspaceTitle)+(row.reason?' · '+row.reason:'')),
            sessionIdView(row.id,purpose),
            h('button',{type:'button',className:'vox-memory-btn vox-memory-btn-primary',disabled:disabled||!row.selectable,
              onClick:()=>{setSourceId(row.id);publishLocal(purpose,'已选择会话 ID，尚未授权。');}},'选择此历史会话'))));
      }
      function grantView(g){
        const info=(state.grantAvailability??[]).find(v=>v.scope===scope&&v.sourceId===g.sourceId),meta=metaFor('history',g.sourceId);
        return h('div',{className:'vox-memory-item',key:g.sourceId},
          h('div',{className:'vox-memory-row'},h('strong',null,meta?.title??info?.title??g.title??'历史来源'),
            h('span',{className:'vox-memory-badge'},g.defaulted||g.mode==='default'||info?.defaulted?'默认检索来源':'已保存授权'),
            (info?.effective===false||info?.enabled===false)?h('span',{className:'vox-memory-badge'},'暂不可检索'):null,
            info?.archived===true?h('span',{className:'vox-memory-badge'},'已归档'):null),
          sessionIdView(g.sourceId,'history'),
          h('p',{className:'vox-memory-help'},'来源工作区 '+workspaceText(g.workspace,info?.workspaceTitle)+(g.grantedAt!=null?' · 授权于 '+dateOf(g.grantedAt):'')),
          info?.reason?h('p',{className:'vox-memory-help'},info.reason):null,
          info?.workspaceMatches===false?h('p',{className:'vox-memory-help'},'与原授权工作区不一致；读取时会拒绝，授权记录仍可撤销。'):null,
          info?.assistantRequired?h('p',{className:'vox-memory-help'},'本会话已开启「紫 · 助手」。请先在会话中关闭助手，再撤销检索授权。'):null,
          h('button',{type:'button',className:'vox-memory-btn',disabled:disabled||info?.assistantRequired===true,title:info?.assistantRequired?'先关闭此会话的「紫 · 助手」，再撤销检索授权。':undefined,onClick:()=>act({type:'revoke-history',scope,sourceId:g.sourceId},null,'history')},'撤销授权'));
      }
      function bindingView(b){
        const m=(state.bindingAvailability??[]).find(v=>v.sessionId===b.sessionId);
        const status=m?.archived===true?'已归档，保留绑定':m?.enabled===false?'本会话助手已关，保留绑定':m?.enabled===true?'已启用小紫记忆 / 学习，原生模式不变':m?.mode==='live-xiaozi'?'原生小紫模式；实际记忆权限以会话开关为准':m?.mode==='live-other'?'原生普通 / 其他模式；实际记忆权限以会话开关为准':'未打开、已关闭或不可用，保留绑定';
        return h('div',{className:'vox-memory-item',key:b.sessionId},
          h('div',{className:'vox-memory-row'},h('strong',null,m?.title??'小紫会话绑定'),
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
        h('style', null, CSS+CONTROL_CSS),
        h('header', {className: 'vox-memory-head'},
          h('span', {className: 'vox-memory-kicker'}, 'VOX MEMORY'),
          h('h1', null, '小紫记忆'),
          h('p', {className: 'vox-memory-subtle'}, '这里是你允许小紫长期记住的资料。事实、偏好和显式指令分开保存；未确认的模型提案不会生效。')),
        error ? h('div', {className: 'vox-memory-alert', role: 'alert'}, error) : null,
        notice ? h('div', {className: 'vox-memory-notice', role: 'status'}, notice) : null,
        h('section', {className: 'vox-memory-card'},
          h('div', {className: 'vox-memory-row vox-memory-toolbar'},
            h('strong',null,'小紫记忆库'),
            h('button', {type: 'button', className: 'vox-memory-btn', disabled: loading, onClick: () => setReload((v) => v + 1)}, loading ? '刷新中…' : '刷新')),
          h('div', {className: 'vox-memory-stats'},
            h('span', null, `${records.length} 条生效记忆`),
            h('span', null, `${pending.length} 条待确认提案`),
            h('span', null, `${bindings.length} 个小紫会话绑定`),
            h('span',null,`${grants.length} 个已保存历史授权`)),
          h('details', {style: {marginTop: '12px'}},
            h('summary', {className: 'vox-memory-help'}, '下一次会带入上下文的原文'),
            preview
              ? h('pre', {className: 'vox-memory-preview'}, preview)
              : h('p', {className: 'vox-memory-help'}, '目前没有可加入上下文的长期记忆。'))),
        h('section',{id:'vox-memory-switch-guide',className:'vox-memory-card'},
          h('h2',null,'会话里的两个开关'),
          h('p',null,h('strong',null,'紫 · 检索：'),'允许其他已开启「紫 · 助手」的会话按需检索本会话的历史。单开检索不会让本会话学习或使用长期记忆。'),
          h('p',null,h('strong',null,'紫 · 助手：'),'让本会话使用小紫长期记忆、学习新事实和偏好，并按需检索已授权的会话。开启助手会同时开启检索；关闭助手后，检索仍开，可单独关闭。'),
          h('p',{className:'vox-memory-help'},'普通新会话默认双关，小紫专属入口默认双开。所有会话使用同一份小紫记忆，不改变 DSH 工作区、原生模式或原生工具权限。'),
          state.scopeMigration?.disabledAssistantCount>0&&!state.scopeMigration.dismissed?h('div',{className:'vox-memory-notice'},
            h('strong',null,'有 '+state.scopeMigration.disabledAssistantCount+' 个旧会话需要重新确认'),
            h('p',null,'这些旧会话的助手与历史授权不一致。为不扩大权限，无法确认的助手不会开启；原有来源授权可在此核对。如需继续使用，请在相应会话重新开启「紫 · 助手」。'),
            state.scopeMigration.reviewSessionIds?.length?h('details',null,h('summary',null,'查看受影响的会话 ID'),...state.scopeMigration.reviewSessionIds.map(id=>h('p',{key:id,className:'vox-memory-mono'},id))):null,
            h('button',{type:'button',className:'vox-memory-btn',disabled,onClick:()=>act({type:'dismiss-scope-migration'},null,'migration')},'知道了，不再提示'),
            localView('migration')):null),
        h('section',{id:'vox-memory-chat-tools',className:'vox-memory-card'},
          h('h2',null,'允许原生对话模式调用小紫检索工具'),
          h('p',null,'仅配置 DSH 原生“对话模式”允许调用哪些工具，不会为任何会话打开助手或授予历史访问权。'),
          h('p',{className:'vox-memory-help'},'本会话要开启「紫 · 助手」，历史来源会话要开启「紫 · 检索」。已运行的 Agent 使用的工具名单与下方保存的配置可能不同。'),
          h('p',{role:'status'},chatToolsLoading?'正在核对当前 DSH 配置…':chatToolsLabels[chatTools?.state]??'状态待核实'),
          chatTools?.profile?h('p',{className:'vox-memory-help'},'配置范围：'+chatTools.profile):null,
          chatTools?.available?h('div',null,
            h('p',null,'已允许的小紫检索工具：'+(relevantChatTools(chatTools.allowed).join('、')||'无')),
            h('p',null,(['pending','needs-recovery'].includes(chatTools.state)?'非插件管理项（保留；状态待核对）：':'原先已允许（保留）：')+(relevantChatTools(chatTools.allowed).filter(name=>!relevantChatTools(chatTools.owned).includes(name)&&!relevantChatTools(chatTools.uncertain).includes(name)).join('、')||'无')),
            h('p',null,'插件管理的新增项：'+(relevantChatTools(chatTools.owned).filter(name=>!relevantChatTools(chatTools.uncertain).includes(name)).join('、')||'无')),
            h('p',{className:'vox-memory-help'},'尚缺：'+(chatToolNames.filter(name=>!relevantChatTools(chatTools.allowed).includes(name)).join('、')||'无'))):null,
          relevantChatTools(chatTools?.uncertain).length?h('p',{className:'vox-memory-alert',role:'alert'},'待核对的工具名：'+relevantChatTools(chatTools.uncertain).join('、')+'；尚未确认归属，当前不能安全自动恢复，请刷新或在原生配置中核对。'):null,
          chatTools?.state==='pending'||chatTools?.state==='needs-recovery'?h('p',{className:'vox-memory-alert',role:'alert'},'配置尚有待核对或恢复的变更；请查看当前状态及允许的操作。不会自动重试修改。'):null,
          chatTools?.reason?h('p',{className:'vox-memory-help'},chatTools.reason):null,
          chatToolsReadError?h('p',{className:'vox-memory-alert',role:'alert'},chatToolsReadError):null,
          chatToolsFeedback?h('p',{className:chatToolsFeedback.error?'vox-memory-alert':'vox-memory-notice',role:chatToolsFeedback.error?'alert':'status'},chatToolsFeedback.text):null,
          chatToolsReview?h('div',{className:'vox-memory-notice'},
            h('p',null,chatToolsReview.enabled?'确认仅新增以下工具到当前 DSH 原生对话模式：':'确认仅移除本插件管理的以下已允许工具：'),
            h('p',{className:'vox-memory-mono'},chatToolsReview.names.join('、')||'无（仅核对或恢复插件管理状态，不改变其他工具）'),
            h('p',{className:'vox-memory-help'},'保留原先已有的工具权限和聊天记录、记忆、监听授权。此操作会持久保存到当前 DSH 配置。'),
            h('div',{className:'vox-memory-row'},
              h('button',{type:'button',className:'vox-memory-btn vox-memory-btn-primary',disabled:chatToolsLoading||chatToolsBusy||disabled||chatTools?.revision!==chatToolsReview.revision,onClick:configureChatTools},chatToolsReview.enabled?'确认开启检索支持':'确认恢复原配置'),
              h('button',{type:'button',className:'vox-memory-btn',disabled:chatToolsBusy,onClick:cancelChatToolsReview},'取消'))):
            h('div',{className:'vox-memory-row'},
              h('button',{type:'button',className:'vox-memory-btn',disabled:chatToolsLoading||chatToolsBusy||disabled||!chatTools?.available||!!relevantChatTools(chatTools.uncertain).length||!chatTools?.canEnable,onClick:()=>reviewChatTools(true)},'开启原生对话检索支持'),
              h('button',{type:'button',className:'vox-memory-btn',disabled:chatToolsLoading||chatToolsBusy||disabled||!chatTools?.available||!!relevantChatTools(chatTools.uncertain).length||!chatTools?.canRestore,onClick:()=>reviewChatTools(false)},'恢复原配置'),
              h('button',{type:'button',className:'vox-memory-btn',disabled:chatToolsLoading||chatToolsBusy,onClick:()=>{cancelChatToolsReview();setChatToolsReload(v=>v+1)}},chatToolsBusy?'配置处理中…':'刷新检索配置'))),
        h('section',{className:'vox-memory-card'},
          h('h2',null,'手动整理记忆'),h('p',null,'仅整理小紫记忆库的事实和偏好，不读取聊天记录。不会自动整理。'),
          review?h('div',{className:'vox-memory-notice'},h('p',null,'将把 '+records.filter(r=>r.kind!=='instruction').length+' 条有效事实和偏好发送给 '+(state.model?.provider??'')+' / '+(state.model?.model??'')+'。若为云模型，文本会离开本机。仅调用一次，校验后执行。'),
            h('button',{type:'button',className:'vox-memory-btn',disabled:disabled||!orgState,onClick:startOrganization},'确认调用一次并整理'),
            h('button',{type:'button',className:'vox-memory-btn',disabled,onClick:()=>setReview(false)},'取消')):
            h('button',{type:'button',className:'vox-memory-btn',disabled:disabled||!orgState||!state.model||!records.some(r=>r.kind!=='instruction'),onClick:()=>setReview(true)},orgRunning?'整理进行中…':'去重 / 去矛盾'),
          ...organizationFeedback),
        h('details',{id:'vox-memory-history-drawer',className:'vox-memory-card',open:historyOpen,onToggle:e=>setHistoryOpen(e.currentTarget.open)},
          h('summary',{className:'vox-drawer-heading'},'DSH 历史访问授权（'+grants.length+'）'),
          h('p',null,'这里与会话中的「紫 · 检索」管理同一份来源授权。历史检索只在需要时读取可见消息，不会将整段历史写入长期记忆。'),
          h('p',{className:'vox-memory-help'},'普通会话默认不作为来源。归档不会自动授权；不可用的会话不会被读取。关闭授权不影响已经显示的引文。'),
          state.grantsMetadataUnavailable?h('p',{className:'vox-memory-alert',role:'alert'},'暂时无法核对默认监听来源，以下保留已保存的授权记录；请刷新后重试。'):null,
          historyPicker(),
          h('label',{htmlFor:'vox-history-id'},'DSH 会话 ID（也可手动填写）'),
          h('input',{id:'vox-history-id',className:'vox-memory-input',autoComplete:'off',value:sourceId,disabled,onChange:e=>{setSourceId(e.target.value);publishLocal('history','');},placeholder:'从 DSH 复制完整会话 ID'}),
          h('button',{type:'button',className:'vox-memory-btn vox-memory-btn-primary',disabled:disabled||!sourceId.trim(),onClick:()=>act({type:'grant-history',scope,sourceId:sourceId.trim()},()=>setSourceId(''),'history')},'授权该会话'),
          localView('history'),
          h('h3',null,'已保存的历史授权（'+grants.length+'）'),
          grants.length?grants.map(grantView):h('p',{className:'vox-memory-help'},'尚无授权。普通会话默认不会被小紫读取。'),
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
        h('details', {id:'vox-memory-records-drawer',className:'vox-memory-card',open:recordsOpen,onToggle:e=>setRecordsOpen(e.currentTarget.open)},
          h('summary',{className:'vox-drawer-heading'},'已生效的记忆（'+records.length+'）'),
          h('p', {className: 'vox-memory-subtle'}, '纠正是替换这条记忆并保留旧版本；撤回会停止使用但保留历史；永久删除不可撤销。'),
          records.length
            ? h('div', {className: 'vox-memory-list'}, records.map(recordView))
            : h('p', {className: 'vox-memory-subtle'}, '还没有生效的长期记忆。你可以在对话里说“记住：……”，或在下面手动添加。')),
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
          h('h2',null,'已绑定的小紫会话'),
          h('p',{className:'vox-memory-help'},'保留已有绑定的来源和时间。绑定不是新的权限；实际状态由各会话的两个开关决定。'),
          ...['preset','user','legacy'].map(type=>{
            const rows=bindings.filter(b=>type==='legacy'?!['preset','user'].includes(b.source):b.source===type);
            return h('div',{key:type},h('h3',null,bindingName(type)+'（'+rows.length+'）'),
              rows.length?rows.map(bindingView):h('p',{className:'vox-memory-help'},'无'));
          }),
          h('p',{className:'vox-memory-help'},'清空小紫记忆库不会删除这些绑定或原生会话。')),
        h('details', {className: 'vox-memory-card vox-memory-danger'},
          h('summary', null, '永久删除全部小紫记忆'),
          h('p',null,'将永久删除全部小紫记忆，包含合并前“个人”和各工作区的记忆。'),
          h('ul',{className:'vox-memory-help'},
            h('li',null,records.length+' 条生效记忆 + '+inactive.length+' 条已撤回 / 失效记忆，以及它们的全部修订。'),
            h('li',null,(state.wipeCounts?.[scope]?.candidates??pending.length)+' 条候选（含历史候选）及 '+(state.wipeCounts?.[scope]?.writes??'所有')+' 条记忆写入副本；排队未处理的记忆也会清除。'),
            h('li',null,'保留 '+bindings.length+' 个小紫会话绑定、'+grants.length+' 个历史授权及 DSH 原生会话。'),
            h('li',null,'保留整理运行的安全状态账本和无原文的防重复标记。将来新的小紫会话陈述仍可学习。')),
          h('p',{className:'vox-memory-help'},'计数为最近刷新时的状态，确认后永久删除这个记忆库中的全部记忆。不是删除聊天记录或撤销历史授权。'),
          h('label', {htmlFor: 'vox-memory-wipe-confirm', className: 'vox-memory-help'}, '输入 DELETE 以确认'),
          h('input', {
            id: 'vox-memory-wipe-confirm', className: 'vox-memory-input', autoComplete: 'off',
            value: wipeText, disabled, onChange: (event) => setWipeText(event.target.value),
          }),
          h('div', {className: 'vox-memory-gap'}),
          h('button', {
            type: 'button', className: 'vox-memory-btn vox-memory-btn-danger', disabled: disabled || wipeText !== 'DELETE',
            onClick: () => act({type: 'wipe', scope, scopeContract:6, confirmText: wipeText}, () => setWipeText(''),'wipe'),
          }, busy === 'wipe' ? '删除中…' : '永久删除全部小紫记忆'),
          localView('wipe')));
    }

    const CONTROL_CSS=`
      .vox-session-controls { display:inline-flex; align-items:center; flex-wrap:nowrap; white-space:nowrap; column-gap:4px; min-width:0; max-width:100%; font-size:12px; line-height:1.3; color:var(--dsw-alias-label-primary); }
      .vox-session-controls button { box-sizing:border-box; display:inline-flex; align-items:center; justify-content:center; flex:0 0 auto; min-height:26px; background:var(--dsw-alias-bg-base); color:inherit; border:1px solid var(--dsw-alias-border-l2); border-radius:6px; font:inherit; padding:2px 6px; }
      .vox-session-controls button[role="switch"] { min-width:6.2em; }
      .vox-session-controls button:not(:disabled) { cursor:pointer; }
      .vox-session-controls button[aria-checked="true"] { color:var(--dsw-alias-brand-primary); border-color:var(--dsw-alias-brand-primary); }
      .vox-session-controls button:disabled { cursor:default; opacity:.7; }
      .vox-session-controls .vox-session-error { white-space:normal; color:var(--dsw-alias-state-error-primary); }
      .vox-session-result { min-width:0; max-width:100%; }
      .vox-session-result [role="alert"] { white-space:normal; font-size:12px; color:var(--dsw-alias-state-error-primary); }
      .vox-controls-placeholder { display:inline-block; width:13em; min-height:26px; }
      .vox-listener-page { width:100%; height:100%; overflow:auto; padding:24px 28px 64px; box-sizing:border-box; }
      .vox-listener-content { max-width:820px; margin:auto; }
      .vox-listener-row { display:flex; gap:12px; align-items:center; justify-content:space-between; padding:12px 0; border-top:1px solid var(--dsw-alias-border-l1); }
      .vox-listener-row > div { min-width:0; overflow-wrap:anywhere; }
      .vox-drawer-heading { cursor:pointer; font-size:16px; font-weight:600; line-height:1.4; }
      .vox-memory-card[open] > .vox-drawer-heading { margin-bottom:12px; }
      @media(max-width:640px){.vox-listener-page{padding:16px 14px 48px}.vox-session-controls{column-gap:3px;font-size:11px}.vox-session-controls button{padding:2px 3px}}
    `;
    function nativeStamp(props) {
      const sessions=props?.useSessions?.(s=>(s.ids??[]).map(id=>{
        const row=s.byId?.[id];return [id,row?.updatedAt,row?.displayTitle,row?.projectionValues?.agentPreset].join('\u001f');
      }).join('\u001e'));
      const archives=props?.useWorkspaces?.(s=>JSON.stringify([(s.archivedSessionIds??[]),(s.items??[]).map(w=>[w.workspaceId,w.title,w.sessionIds]) ]));
      return String(sessions??'')+'\u001d'+String(archives??'');
    }
    function useChanges(subscribe) {
      const [version,setVersion]=useState(0);
      useEffect(()=>subscribe?.(()=>setVersion(n=>n+1)),[subscribe]);
      return [version,()=>setVersion(n=>n+1)];
    }
    function SessionControls({callHost,subscribe,sessionId,nativePreset,running,workspaceStamp,removed,seat}) {
      const [snapshot,setSnapshot]=useState(null),[loading,setLoading]=useState(true),[readError,setReadError]=useState('');
      const [busy,setBusy]=useState(''),[feedback,setFeedback]=useState(null);
      const mutation=useRef(null);
      const [version,refresh]=useChanges(subscribe);
      useEffect(()=>{
        let live=true;
        const controller=new AbortController();
        setLoading(true);setReadError('');
        callHost('session-controls',{sessionId},controller.signal).then(result=>{
          if(!live)return;
          if(result?.ok&&result.value?.sessionId===sessionId){
            setSnapshot(result.value);
          }else{
            setSnapshot(null);setReadError(result?.error?.message??'无法读取本会话的小紫权限。');
          }
        }).catch(()=>{if(live){setSnapshot(null);setReadError('连接中断，无法确认本会话的小紫权限。')}}).finally(()=>{if(live)setLoading(false)});
        return()=>{live=false;controller.abort()};
      },[callHost,sessionId,nativePreset,running,workspaceStamp,removed,version]);
      useEffect(()=>()=>{mutation.current?.abort();mutation.current=null},[sessionId]);
      async function change(type,enabled){
        if(mutation.current||loading||!snapshot?.exists||!(type==='set-source'?sourceWritable:receiverWritable))return;
        const controller=new AbortController();mutation.current=controller;setBusy(type);setFeedback(null);
        try{
          const result=await callHost('action',{type,sessionId,scope:'personal',enabled},controller.signal);
          if(controller.signal.aborted)return;
          if(!result?.ok)setFeedback({error:true,text:result?.error?.message??'小紫权限未能更新。'});
        }catch{if(!controller.signal.aborted)setFeedback({error:true,text:'连接中断，请刷新确认权限是否已保存。不会自动重试。'})}
        finally{if(mutation.current===controller){mutation.current=null;setBusy('');refresh()}}
      }
      if(readError)return h('div',{className:'vox-session-controls'},h('style',null,CONTROL_CSS),
        h('span',{className:'vox-session-error',role:'alert'},readError),
        h('button',{type:'button',onClick:refresh},'重试读取权限'));
      if(!snapshot?.exists)return loading?h('div',{className:'vox-session-controls','aria-busy':true,'aria-label':'正在核实小紫权限'},h('style',null,CONTROL_CSS),h('span',{className:'vox-controls-placeholder','aria-hidden':true})):null;
      const source=snapshot.source??{},receiver=snapshot.receiver??{};
      const sourceOn=source.enabled===true||source.scopes?.includes('personal')===true||source.storedScopes?.includes('personal')===true;
      const receiverOn=receiver.enabled===true||receiver.storedEnabled===true;
      const blocked=loading||busy!=='';
      const sourceWritable=!receiverOn&&!source.assistantRequired&&snapshot.canToggleSource===true&&(sourceOn||source.allowedScopes?.includes('personal')===true);
      const receiverWritable=snapshot.canToggleReceiver===true&&(receiverOn||(!running&&receiver.allowedScopes?.includes('personal')===true));
      const controls=h('div',{className:'vox-session-controls',role:'group','aria-label':'本会话的小紫权限','aria-busy':!!blocked,'data-vox-memory-seat':seat},
        h('style',null,CONTROL_CSS),
        h('button',{type:'button',role:'switch','aria-label':'紫 · 检索','aria-checked':sourceOn,
          title:receiverOn?'关闭「紫 · 助手」后可单独关闭检索':'允许已开启紫 · 助手的会话检索本会话',
          disabled:blocked||!sourceWritable,onClick:()=>change('set-source',!sourceOn)},'紫 · 检索 '+(sourceOn?'开':'关')),
        h('button',{type:'button',role:'switch','aria-label':'紫 · 助手','aria-checked':receiverOn,
          title:running&&!receiverOn?'当前轮次结束后可开启助手':'让本会话使用小紫记忆并检索已授权历史',
          disabled:blocked||!receiverWritable,onClick:()=>change('set-receiver',!receiverOn)},'紫 · 助手 '+(receiverOn?'开':'关')));
      return feedback?.error?h('div',{className:'vox-session-result'},controls,h('p',{role:'alert'},feedback.text)):controls;
    }

    function ListenerPanel({callHost,subscribe,openSession,stamp}) {
      const [snapshot,setSnapshot]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
      const [version,refresh]=useChanges(subscribe);
      useEffect(()=>{
        let live=true;const controller=new AbortController();setLoading(true);setError('');
        callHost('list-listeners',null,controller.signal).then(result=>{
          if(!live)return;
          if(result?.ok)setSnapshot(result.value);
          else{setSnapshot(null);setError(result?.error?.message??'无法读取监听会话。')}
        }).catch(()=>{if(live){setSnapshot(null);setError('无法读取监听会话，请重试。')}}).finally(()=>{if(live)setLoading(false)});
        return()=>{live=false;controller.abort()};
      },[callHost,stamp,version]);
      const rows=[...(snapshot?.items??[])].sort((a,b)=>(Number(b.updatedAt)||0)-(Number(a.updatedAt)||0)||String(a.id).localeCompare(String(b.id)));
      return h('div',{className:'vox-listener-page'},h('style',null,CSS+CONTROL_CSS),
        h('div',{className:'vox-listener-content'},
          h('header',{className:'vox-memory-head'},h('h1',null,'小紫监听'),
            h('p',{className:'vox-memory-subtle'},'已开启「紫 · 检索」的会话，按最近活动排序。会话仍保留在原来的 DSH 工作区。')),
          h('div',{className:'vox-memory-row'},
            h('button',{type:'button',className:'vox-memory-btn',disabled:loading,onClick:refresh},'刷新监听列表')),
          error?h('p',{className:'vox-memory-alert',role:'alert'},error):null,
          h('section',{className:'vox-memory-card','aria-label':'检索来源'},
            h('h2',null,'会话（'+rows.length+'）'),
            loading?h('p',{role:'status',className:'vox-memory-help'},'正在同步监听会话…'):null,
            !loading&&snapshot&&rows.length===0?h('p',{className:'vox-memory-help'},'尚无开启监听的可用会话。'):null,
            ...rows.map(r=>h('div',{className:'vox-listener-row',key:r.id},
              h('div',null,h('strong',null,r.title??'未命名会话'),
                h('p',{className:'vox-memory-help'},(r.workspaceTitle?'工作区 · '+r.workspaceTitle:r.workspaceId?'工作区 · '+r.workspaceId:'未归属工作区')+(r.archived?' · 已归档':'')+' · '+dateOf(r.updatedAt)),
                h('code',{className:'vox-memory-mono',title:r.id},r.id)),
              h('button',{type:'button',className:'vox-memory-btn',disabled:loading||r.archived===true,
                title:r.archived?'宿主不允许直接打开已归档会话，请先用原生入口取消归档。':'打开原生 DSH 会话',
                onClick:()=>{try{openSession(r.id)}catch{setError('宿主无法打开该会话，请刷新核对其状态。')}}},
                r.archived?'已归档':'打开原会话'))))));
    }

    function label() {
      return typeof navigator !== 'undefined' && /^zh\b/i.test(navigator.language ?? '') ? '小紫记忆' : 'Vox Memory';
    }

    return {
      inject: ['slots', 'connection', 'uiWorkspace'],
      apply(ctx) {
        // All three surfaces share one invalidation signal after an authorization
        // mutation. The persisted host state (never this signal) determines access.
        const listeners=new Set();
        const subscribe=fn=>{listeners.add(fn);return()=>listeners.delete(fn)};
        const accessActions=new Set(['grant-history','revoke-history','bind-session','set-source','set-receiver']);
        async function callHost(endpoint,payload,signal){
          try{return await ctx.connection.rpc.call('/vox-memory',endpoint,payload??null,signal??new AbortController().signal)}
          finally{
            if(endpoint==='action'&&accessActions.has(payload?.type))for(const notify of [...listeners]){try{notify()}catch{}}
          }
        }
        function SessionSeat(props,seat){
          const sessionId=props.sessionId;
          const preset=props.useSessions?.(state=>state.byId?.[sessionId]?.projectionValues?.agentPreset);
          const running=props.useSession?.(value=>value.running),removed=props.useSession?.(value=>value.removed);
          const workspaceStamp=props.useWorkspaces?.(s=>JSON.stringify([(s.archivedSessionIds??[]).includes(sessionId),
            (s.items??[]).filter(w=>(w.sessionIds??[]).includes(sessionId)).map(w=>[w.workspaceId,w.title])]));
          return sessionId?h(SessionControls,{key:sessionId,callHost,subscribe,sessionId,nativePreset:preset,running,removed,workspaceStamp,seat}):null;
        }
        function VirtualPanel(props){
          return h(ListenerPanel,{callHost,subscribe,openSession:id=>ctx.uiWorkspace.openSession(id),stamp:nativeStamp(props)});
        }
        function Section(props){
          return h(MemorySettings,{callHost,subscribe,stamp:nativeStamp(props)});
        }
        // Public session seats: the hero is mounted after a real native Session
        // exists; the utility row is before the existing header More button.
        // No registration replaces the preset selector, header or workspace tree.
        for(const name of ['conversation.hero.options','conversation.session.header.utilities']){
          ctx.slots.inject(name,()=>ctx.slots.register({name,id:'vox-memory-session-controls',order:75},props=>SessionSeat(props,name==='conversation.hero.options'?'hero':'header')));
        }
        const panelId='vox-memory-listeners';
        if(typeof ctx.uiWorkspace?.openSession==='function'){
          ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:panelId},VirtualPanel));
          ctx.slots.inject('sidebar.panellist',()=>ctx.slots.register({
            name:'sidebar.panellist',id:panelId,order:47,label:()=> '小紫监听',
          },()=>h('svg',{width:20,height:20,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.6,'aria-hidden':true},h('path',{d:'M3 6h7l2 2h9v11H3z'}),h('path',{d:'M8 13h8M8 16h6'}))));
        }
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'vox-memory', order: 30, label,
        }, Section));
      },
    };
  },
});