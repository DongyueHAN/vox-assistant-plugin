import {appendFileSync} from 'node:fs';

export const inject = ['llm'];

function blockText(block) {
  return block?.type === 'text' ? block.text ?? '' : '';
}

function messageText(message) {
  if (typeof message?.content === 'string') return message.content;
  if (Array.isArray(message?.content)) return message.content.map(blockText).join('\n');
  return '';
}

function visibleText(options) {
  const messages = Array.isArray(options.messages) ? options.messages : [];
  return messages.map(messageText).join('\n');
}

function lastUserText(options) {
  const messages = Array.isArray(options.messages) ? options.messages : [];
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user' && messages[i].source?.kind === 'user') return messageText(messages[i]);
  }
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') return messageText(messages[i]);
  }
  return '';
}

function reply(options) {
  const prompt = visibleText(options);
  const last = lastUserText(options);
  if (last.includes('晚上吃什么')) return prompt.includes('我不吃香菜') ? 'FACT_VISIBLE' : 'FACT_ABSENT';
  if (/记住[：:]/.test(last)) return 'DIRECTIVE_ACCEPTED';
  if (last.includes('查询记忆')) {
    if (!options.tools?.some((tool) => tool.name === 'vox_memory_search')) return 'MEMORY_TOOL_ABSENT';
    return 'MEMORY_TOOL_VISIBLE';
  }
  return 'MOCK_OK';
}

export function apply(ctx) {
  const adapter = {
    providerInfo(provider) {
      return {id: provider, name: 'Vox deterministic test model'};
    },
    async listModels(provider) {
      return [{provider, id: 'mock', name: 'Vox test mock', inputModalities: ['text']}];
    },
    async resolveModel(provider, model) {
      return {provider, id: model, name: 'Vox test mock', inputModalities: ['text'], contextWindow: 128000};
    },
    providerRetryPolicy() {
      return undefined;
    },
    imageRequestPricing() {
      return undefined;
    },
    imageRequestTarget(_provider, _model, image) {
      return {width: image.width, height: image.height, maxImageBytes: image.bytes, imageTargetBytes: image.bytes};
    },
    async prepareCall(provider, model, signal) {
      const resolved = await adapter.resolveModel(provider, model, signal);
      return {model: resolved, stream: (options) => adapter.stream(options)};
    },
    async *stream(options) {
      if (options.signal?.aborted) throw options.signal.reason ?? new Error('aborted');
      if (process.env.VOX_MOCK_LOG) {
        appendFileSync(process.env.VOX_MOCK_LOG, JSON.stringify({
          last: lastUserText(options),
          messages: (options.messages ?? []).map((message) => ({
            role: message.role,
            source: message.source?.kind ?? null,
            content: message.content,
          })),
          tools: (options.tools ?? []).map((tool) => tool.name),
        }) + '\n');
      }
      const text = reply(options);
      yield {type: 'block-start', index: 0, blockType: 'text'};
      yield {type: 'text-delta', index: 0, text};
      yield {type: 'block-end', index: 0, block: {type: 'text', text}};
      yield {type: 'finish', reason: {kind: 'stop'}};
    },
  };
  ctx.effect(() => ctx.llm.registerAdapter(['vox-test'], adapter));
}
