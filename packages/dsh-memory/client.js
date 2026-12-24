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

    function scopeName(scope) {
      return scope === 'personal' ? '个人' : '工作区 · ' + scope.slice('workspace:'.length);
    }

    function kindName(kind) {
      if (kind === 'preference') return '偏好';
      if (kind === 'instruction') return '指令';
      return '事实';
    }

    function sourceLine(source) {
      const s = source ?? {};
      if (s.sessionId) return `来源：会话 ${s.sessionId}${s.seq == null ? '' : ' · 事件 ' + s.seq}`;
      if (s.actor) return `来源：${s.actor}`;
      return '来源：用户';
    }

    function SourceDetails({source}) {
      if (!source?.quote) return null;
      return h('details', {className: 'vox-memory-help'},
        h('summary', null, '原始依据'),
        h('blockquote', {className: 'vox-memory-quote'}, source.quote));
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
      const [review,setReview]=useState(false);
      const [organizationStatus,setOrganizationStatus]=useState(null);
      const [organizationError,setOrganizationError]=useState(null);
      const [organizationRequest,setOrganizationRequest]=useState(null);
      const flight=useRef(null);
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
            if (!result.value.scopes.includes(scope)) setScope(result.value.scopes[0] ?? 'personal');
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

      // Read the host's real durable phase, not a simulated progress bar.
      // Continue while a request is outstanding, even if the action transport
      // takes time; loading a reopened settings page reads prior outcomes.
      useEffect(()=>{
        const controller=new AbortController();let live=true,timer,wasActive=false;
        async function poll(){
          try{
            const response=await callHost('organization-status',{scope},controller.signal);
            if(!live)return;
            if(!response?.ok){setOrganizationError({scope,text:'无法读取整理运行状态，请刷新核对。'});}
            else{
              const value=response.value;
              setOrganizationStatus({scope,...value});
              if(wasActive&&!value.active)setReload(v=>v+1);
              wasActive=value.active;
            }
          }catch{if(live)setOrganizationError({scope,text:'整理状态连接中断，请刷新核对。'});}
          if(live&&(wasActive||flight.current?.scope===scope))timer=setTimeout(poll,550);
        }
        void poll();
        return()=>{live=false;clearTimeout(timer);controller.abort()};
      },[callHost,scope,reload,organizationRequest?.requestId]);

      async function startOrganization(){
        if(flight.current||busy||!state?.model||organizationStatus?.scope===scope&&organizationStatus.active)return;
        const requestId=crypto.randomUUID();
        const request={scope,requestId};flight.current=request;
        setOrganizationRequest(request);setOrganizationError(null);setReview(false);setBusy('organize');
        try{
          const result=await callHost('action',{type:'organize',manual:true,scope,requestId,provider:state.model.provider,model:state.model.model});
          if(!result?.ok)setOrganizationError({scope,text:result?.error?.message??'整理请求失败，请核对下方运行状态。'});
          else if(result.value?.run){
            const run={requestId,...result.value.run};
            setOrganizationStatus(before=>({scope,active:false,runs:[run,...(before?.scope===scope?before.runs??[]:[]).filter(r=>r.requestId!==requestId)].slice(0,10)}));
          }
        }catch{
          setOrganizationError({scope,text:'整理请求连接中断；请查看运行状态，不能据此判断是否已经提交。不会自动重试。'});
        }finally{
          flight.current=null;setOrganizationRequest(null);setBusy('');setRevisions(null);setReload(v=>v+1);
        }
      }

      async function act(payload, after) {
        if (busy||flight.current) return;
        setBusy(payload.type);
        setError('');
        setNotice('');
        try {
          const result = await callHost('action', payload);
          if (!result?.ok) {
            setError(result?.error?.message ?? '操作失败。');
            return;
          }
          setNotice(result.value?.message ?? '已完成。');
          setRevisions(null);
          if (after) after();
          setReload((value) => value + 1);
        } catch (cause) {
          setError(cause?.message ?? String(cause));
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
      const bindings = state.bindings.filter((binding) => binding.scope === scope);
      const preview = state.previews[scope] ?? '';
      const orgState=organizationStatus?.scope===scope?organizationStatus:null;
      const orgRunning=orgState?.active===true||organizationRequest?.scope===scope;
      const disabled = busy !== ''||orgRunning;
      const scopeOptions = state.scopes.map((value) => h('option', {key: value, value}, scopeName(value)));

      const phaseLabel={preparing:'正在准备',calling:'正在调用模型',validating:'正在校验',committing:'正在提交',committed:'已提交，等待本地检查点',succeeded:'整理完成',failed:'整理失败',interrupted:'整理中断',unknown:'结果未确认'};
      const latest=organizationRequest?.scope===scope?(orgState?.runs??[]).find(r=>r.requestId===organizationRequest.requestId):
        ((orgState?.runs??[]).find(r=>r.requestId===orgState?.activeRequestId)??orgState?.runs?.[0]);
      function runView(run){
        return h('div',{key:run.requestId,className:run.phase==='failed'||run.phase==='unknown'||run.phase==='interrupted'?'vox-memory-alert':'vox-memory-notice',role:run.phase==='failed'?'alert':'status'},
          h('strong',null,phaseLabel[run.phase]??'整理状态'),
          h('p',null,run.diagnostic),
          h('p',{className:'vox-memory-help'},'开始：'+dateOf(run.startedAt)+' · 状态更新：'+dateOf(run.updatedAt)+(run.finishedAt?(run.phase==='committed'?' · 持久提交：':' · 结束：')+dateOf(run.finishedAt):'')),
          run.changed!==null&&run.changed!==undefined?h('p',null,'更新 '+run.changed+' 条记忆 · '+(run.unresolved?.length??0)+' 组未决冲突'+(run.changed===0?' · 没有安全变更':'')):null,
          run.code?h('p',{className:'vox-memory-mono'},'诊断码：'+run.code+(run.failedPhase?' · 停止阶段：'+phaseLabel[run.failedPhase]:'')):null,
          ...(run.unresolved??[]).map((c,i)=>h('div',{key:i},
            h('p',null,c.reason),...c.ids.map(id=>h('p',{key:id,className:'vox-memory-help'},(state.records.find(r=>r.id===id&&r.scope===scope)?.text??id))))));
      }
      const organizationFeedback=[
        organizationError?.scope===scope?h('p',{key:'error',className:'vox-memory-alert',role:'alert'},organizationError.text):null,
        organizationRequest?.scope===scope&&!latest?h('p',{key:'request',role:'status'},'已提交确认，正在等待宿主记录准备阶段…'):null,
        latest?runView(latest):null,
        (orgState?.runs??[]).some(r=>r.requestId!==latest?.requestId)?h('details',{key:'runs'},h('summary',null,'最近整理记录'),...(orgState.runs??[]).filter(r=>r.requestId!==latest?.requestId).map(runView)):null,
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
          h('div', {className: 'vox-memory-help'}, sourceLine(record.source)),
          h(SourceDetails, {source: record.source}),
          h('button',{type:'button',className:'vox-memory-btn',disabled,onClick:async()=>{try{const res=await callHost('history',{id:record.id,scope});if(res?.ok)setRevisions({id:record.id,rows:res.value});else setError(res?.error?.message??'读取版本失败')}catch{setError('读取版本失败')}}},'查看版本和依据'),
          revisions?.id===record.id?h('details',{open:true},h('summary',null,'修订历史'),...revisions.rows.map(r=>h('p',{key:r.revision},'v'+r.revision+' · '+r.text+' · '+sourceLine(r.source)+' · '+(r.source.quote??'')+(r.source.evidenceRefs||r.source.evidence?' · 关联版本 '+JSON.stringify(r.source.evidenceRefs??r.source.evidence):'')))):null,
          isEditing
            ? h('div', {className: 'vox-memory-gap'},
              h('textarea', {
                className: 'vox-memory-textarea',
                'aria-label': '纠正后的记忆原文',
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
                id: 'vox-memory-scope-select', className: 'vox-memory-select', value: scope,disabled:orgRunning,
                onChange: (event) => { setScope(event.target.value); setReview(false);setOrganizationError(null);setRevisions(null);setSourceId('');setEditing(null); setDeleting(null); setWipeText(''); },
              }, scopeOptions)),
            h('button', {type: 'button', className: 'vox-memory-btn', disabled: loading, onClick: () => setReload((v) => v + 1)}, loading ? '刷新中…' : '刷新')),
          h('div', {className: 'vox-memory-stats'},
            h('span', null, `${records.length} 条生效记忆`),
            h('span', null, `${pending.length} 条待确认提案`),
            h('span', null, `${bindings.length} 个会话绑定`)),
          h('details', {style: {marginTop: '12px'}},
            h('summary', {className: 'vox-memory-help'}, '下一次会带入上下文的原文'),
            preview
              ? h('pre', {className: 'vox-memory-preview'}, preview)
              : h('p', {className: 'vox-memory-help'}, '这个作用域目前不会向模型加入任何记忆。'))),
        h('section',{className:'vox-memory-card'},
          h('h2',null,'手动整理记忆'),h('p',null,'仅整理当前作用域的事实和偏好，不读取聊天记录。不会自动整理。'),
          review?h('div',{className:'vox-memory-notice'},h('p',null,'将把 '+records.filter(r=>r.kind!=='instruction').length+' 条有效事实和偏好发送给 '+(state.model?.provider??'')+' / '+(state.model?.model??'')+'。若为云模型，文本会离开本机。仅调用一次，校验后执行。'),
            h('button',{type:'button',className:'vox-memory-btn',disabled,onClick:startOrganization},'确认调用一次并整理'),
            h('button',{type:'button',className:'vox-memory-btn',disabled,onClick:()=>setReview(false)},'取消')):
            h('button',{type:'button',className:'vox-memory-btn',disabled:disabled||!state.model||!records.some(r=>r.kind!=='instruction'),onClick:()=>setReview(true)},orgRunning?'整理进行中…':'去重 / 去矛盾'),
          ...organizationFeedback),
        h('section',{className:'vox-memory-card'},
          h('h2',null,'DSH 历史访问授权'),h('p',null,'不是长期记忆。只分享指定的普通会话给此作用域的小紫，在你要求回顾时可返回引文。撤销不删除已在对话中显示的引文。'),
          h('label',null,'普通 DSH 会话 ID ',h('input',{value:sourceId,disabled,onChange:e=>setSourceId(e.target.value)})),
          h('button',{type:'button',className:'vox-memory-btn',disabled:disabled||!sourceId.trim(),onClick:()=>act({type:'grant-history',scope,sourceId:sourceId.trim()},()=>setSourceId(''))},'授权该会话'),
          ...(state.grants??[]).filter(g=>g.scope===scope).map(g=>h('p',{key:g.sourceId},g.sourceId+' ',h('button',{type:'button',className:'vox-memory-btn',disabled,onClick:()=>act({type:'revoke-history',scope,sourceId:g.sourceId})},'撤销授权')))),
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
        h('details',{className:'vox-memory-card'},h('summary',null,'更换小紫会话作用域'),
          h('p',null,'仅限已打开的小紫会话。工作区必须是宿主登记的当前会话所属工作区。已有聊天记录的会话不能跨作用域重绑；请先新建空白会话，原对话保持不动。'),
          h('label',null,'小紫会话 ID ',h('input',{value:bindId,disabled,onChange:e=>setBindId(e.target.value)})),
          h('label',null,'作用域 ',h('input',{value:bindValue,disabled,onChange:e=>setBindValue(e.target.value),placeholder:'personal 或 workspace:<id>'})),
          h('button',{type:'button',disabled:disabled||!bindId.trim()||!bindValue.trim(),onClick:()=>act({type:'bind-session',sessionId:bindId.trim(),scope:bindValue.trim()})},'绑定会话')),
        bindings.length
          ? h('section', {className: 'vox-memory-card'},
            h('h2', null, '绑定到这个作用域的会话'),
            h('p', {className: 'vox-memory-help'}, '显示现存绑定。普通会话的旧绑定不会授予记忆访问权。'),
            h('div', {className: 'vox-memory-list'}, bindings.map((binding) =>
              h('div', {key: binding.sessionId, className: 'vox-memory-mono'}, `${shortId(binding.sessionId, 34)} · ${binding.source}`))))
          : null,
        h('details', {className: 'vox-memory-card vox-memory-danger'},
          h('summary', null, '永久清空这个作用域'),
          h('p', {className: 'vox-memory-help'}, '这会永久删除该作用域中的全部记忆、修订和候选。DSH 的会话记录和绑定本身不会被删除。'),
          h('label', {htmlFor: 'vox-memory-wipe-confirm', className: 'vox-memory-help'}, '输入 DELETE 以确认'),
          h('input', {
            id: 'vox-memory-wipe-confirm', className: 'vox-memory-input', autoComplete: 'off',
            value: wipeText, disabled, onChange: (event) => setWipeText(event.target.value),
          }),
          h('div', {className: 'vox-memory-gap'}),
          h('button', {
            type: 'button', className: 'vox-memory-btn vox-memory-btn-danger', disabled: disabled || wipeText !== 'DELETE',
            onClick: () => act({type: 'wipe', scope, confirmText: wipeText}, () => setWipeText('')),
          }, busy === 'wipe' ? '清空中…' : '永久清空这个作用域')));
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