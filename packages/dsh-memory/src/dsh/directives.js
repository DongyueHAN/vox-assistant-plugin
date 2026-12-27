import {MAX_STATEMENT_LENGTH} from '../core/model.js';

// Only an unambiguous command prefix is accepted here. "我不吃香菜" and
// questions such as "你记住了吗" are deliberately not memory directives.
const DIRECTIVE = /^(?:请)?(?:你)?(?:记住|记下|记一下)(?:一下)?[：:，,\t ]+([\s\S]+)$/u;

export function parseRememberDirective(text) {
  if (typeof text !== 'string') return null;
  const value = text.trim();
  const match = DIRECTIVE.exec(value);
  if (!match) return null;
  const statement = match[1].trim();
  if (!statement || statement.length > MAX_STATEMENT_LENGTH) return null;
  // A prefix that contains an explicit instruction is handled by the user-facing
  // rule editor, not silently turned into a data memory.
  if (/^(?:规则|规矩|要求)[：:，,\s]/u.test(statement)) return null;
  return {text: statement};
}
