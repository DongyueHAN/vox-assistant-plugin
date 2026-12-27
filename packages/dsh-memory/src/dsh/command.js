import {PERSONAL_SCOPE} from '../core/model.js';

function oneLine(text, max = 180) {
  const flat = String(text).replace(/\s+/gu, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function recordLine(record, {source = false} = {}) {
  const since = new Date(record.validFrom).toISOString().slice(0, 10);
  const origin = source && record.source?.sessionId
    ? `; source=${record.source.sessionId}#${record.source.seq ?? '?'}`
    : '';
  return `${record.id}  [${record.kind}/${record.state}; rev ${record.revision}; ${since}${origin}] ${oneLine(record.text)}`;
}

function commandHelp() {
  return [
    'Vox Memory commands:',
    '  /vox-memory list                 active memories in this session scope',
    '  /vox-memory pending              model proposals awaiting your decision',
    '  /vox-memory preview              exact text that will enter the next context',
    '  /vox-memory add <text>           write a user fact into this scope',
    '  /vox-memory correct <id> <text>  correct one active memory',
    '  /vox-memory retract <id>         stop using a memory, keep version history',
    '  /vox-memory forget <id>          permanently delete a memory and its copies',
    '  /vox-memory confirm <id>         accept a pending model proposal',
    '  /vox-memory reject <id>          dismiss a pending model proposal',
    '  /vox-memory instruction <text>   add an explicit user-enabled instruction',
    '  /vox-memory bind personal        compatibility alias (one unified memory)',
    '  /vox-memory wipe confirm-all     permanently delete all unified memories',
  ].join('\n');
}

// Authorization belongs to the live host. Never cache a principal or a
// session binding when registering the command.
export function createMemoryCommand({engine, canUse, bindFromSettings, reportError}) {
  return {
    name: 'vox-memory',
    description: 'View and control scoped long-term memories for this session',
    input: {hint: 'list | pending | preview | add <text> | confirm <id> | ...'},
    handler: async ({agent, rawInput}) => {
      const sessionId = String(agent.id);
      const words = String(rawInput ?? '').trim().split(/\s+/u);
      const action = (words.shift() || 'help').toLowerCase();
      const rest = String(rawInput ?? '').trim().slice(action.length).trim();
      try {
        if (!canUse(agent)) return {kind:'error',text:'Owner identity is unavailable here. Use Settings → 小紫记忆 inside your owner client.'};
        if (action === 'help' || action === '') return {kind: 'success', text: commandHelp()};
        if (action === 'bind') {
          const scope = rest;
          if(scope!==PERSONAL_SCOPE)return {kind:'error',text:'Vox now uses one unified owner memory. Use 紫 · 助手 in this session.'};
          await bindFromSettings(sessionId,scope);
          return {kind:'success',text:'This session uses unified Vox memory.'};
        }
        const binding = engine.bindingFor(sessionId);
        if (!binding) {
          return {kind: 'error', text: 'This session has no memory scope. Enable 紫 · 助手 in the session first.'};
        }
        const scope = binding.scope;
        if (action === 'list') {
          const records = (await engine.list({scope, state: 'active'})).sort((a, b) => b.updatedAt - a.updatedAt);
          const pending = (await engine.listCandidates({scope, state: 'pending'})).length;
          return {
            kind: 'success',
            text: records.length || pending
              ? `${records.length} active memory item(s) in ${scope}${pending ? `; ${pending} pending proposal(s)` : ''}:\n${records.slice(0, 30).map((r) => recordLine(r, {source: true})).join('\n')}`
              : `No memories in ${scope}.`,
          };
        }
        if (action === 'pending') {
          const candidates = await engine.listCandidates({scope, state: 'pending'});
          return {
            kind: 'success',
            text: candidates.length
              ? candidates.map((c) => `${c.id}  [${c.kind}${c.targetId ? `; corrects ${c.targetId}` : ''}] ${oneLine(c.text)}`).join('\n')
              : 'No pending model proposals.',
          };
        }
        if (action === 'preview') {
          const compiled = engine.promptForScopeSync(scope);
          return {
            kind: 'success',
            text: compiled.text || 'Vox Memory currently contributes nothing to this context.',
          };
        }
        if (action === 'add') {
          if (!rest) return {kind: 'error', text: 'Usage: /vox-memory add <text>'};
          const record = await engine.remember({
            scope, kind: 'fact', text: rest, source: {kind: 'user', actor: 'command'},
          });
          return {kind: 'success', text: `Stored ${record.id}. It becomes visible from the next turn.`};
        }
        if (action === 'instruction') {
          if (!rest) return {kind: 'error', text: 'Usage: /vox-memory instruction <text>'};
          const record = await engine.remember({
            scope, kind: 'instruction', text: rest, source: {kind: 'user', actor: 'command'},
          });
          return {kind: 'success', text: `Stored explicit instruction ${record.id}. It is separate from stored facts.`};
        }
        if (action === 'correct') {
          const parsed = /^(\S+)\s+([\s\S]+)$/u.exec(rest);
          const id = parsed?.[1];
          const text = parsed?.[2].trim();
          if (!id || !text) return {kind: 'error', text: 'Usage: /vox-memory correct <id> <text>'};
          const record = await engine.list({scope}).then((rs) => rs.find((r) => r.id === id));
          if (!record) return {kind: 'error', text: 'No such active memory in this session scope.'};
          const corrected = await engine.correct(id, {text, source: {kind: 'user', actor: 'command'}});
          return {kind: 'success', text: `Corrected ${corrected.id} to revision ${corrected.revision}.`};
        }
        if (action === 'retract') {
          if (!rest) return {kind: 'error', text: 'Usage: /vox-memory retract <id>'};
          const record = await engine.list({scope}).then((rs) => rs.find((r) => r.id === rest));
          if (!record) return {kind: 'error', text: 'No such active memory in this session scope.'};
          const retracted = await engine.retract(rest, {source: {kind: 'user', actor: 'command'}});
          return {kind: 'success', text: `Retracted ${retracted.id}; its version history remains.`};
        }
        if (action === 'forget') {
          if (!rest) return {kind: 'error', text: 'Usage: /vox-memory forget <id>'};
          const record = await engine.list({scope}).then((rs) => rs.find((r) => r.id === rest));
          if (!record) return {kind: 'error', text: 'No such active memory in this session scope.'};
          await engine.forget(rest);
          return {kind: 'success', text: `Permanently deleted ${rest} from Vox Memory. DSH Session logs were not changed.`};
        }
        if (action === 'confirm' || action === 'reject') {
          if (!rest) return {kind: 'error', text: `Usage: /vox-memory ${action} <candidate-id>`};
          const candidate = await engine.listCandidates({scope}).then((cs) => cs.find((c) => c.id === rest));
          if (!candidate) return {kind: 'error', text: 'No such proposal in this session scope.'};
          const result = action === 'confirm'
            ? await engine.confirmCandidate(rest, {by: 'user'})
            : await engine.rejectCandidate(rest);
          return {
            kind: 'success',
            text: action === 'confirm'
              ? `Confirmed. Memory ${result.memoryId} is now active and will be considered from the next turn.`
              : `Rejected ${result.id}; it remains inactive.`,
          };
        }
        if (action === 'wipe') {
          if (rest !== 'confirm-all') return {kind: 'error', text: 'This permanently deletes ALL unified Vox memories, including migrated workspaces. Run /vox-memory wipe confirm-all.'};
          const count = await engine.forgetAll({scope});
          return {kind: 'success', text: `Permanently deleted ${count} memory record(s) in ${scope}.`};
        }
        return {kind: 'error', text: `Unknown action. Run /vox-memory help.\n${commandHelp()}`};
      } catch (error) {
        return {kind: 'error', text: reportError(error)};
      }
    },
  };
}
