import {createHash, randomUUID} from 'node:crypto';

export const SCHEMA_VERSION = 1;
export const PERSONAL_SCOPE = 'personal';
export const MEMORY_KINDS = Object.freeze(['fact', 'preference', 'instruction']);
export const RECORD_STATES = Object.freeze(['active', 'superseded', 'retracted']);
export const CANDIDATE_STATES = Object.freeze(['pending', 'confirmed', 'rejected']);
export const WRITE_STATES = Object.freeze(['queued', 'applied', 'discarded']);
export const MAX_STATEMENT_LENGTH = 2000;
export const MAX_CANDIDATES_PER_SCOPE = 32;
export const DEFAULT_INJECTION_CHARS = 2000;

export class MemoryError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'MemoryError';
    this.code = code;
    this.details = details;
  }
}

export function fail(code, message, details) {
  throw new MemoryError(code, message, details);
}

export function assertString(value, name, {min = 1, max = 4000} = {}) {
  if (typeof value !== 'string') fail('INVALID_INPUT', `${name} must be a string`);
  const trimmed = value.trim();
  if (trimmed.length < min) fail('INVALID_INPUT', `${name} must not be empty`);
  if (trimmed.length > max) fail('INVALID_INPUT', `${name} is longer than ${max} characters`);
  return trimmed;
}

export function assertScope(scope) {
  if (typeof scope !== 'string' || !scope) fail('INVALID_INPUT', 'scope must be a string');
  if (scope === PERSONAL_SCOPE) return scope;
  if (scope.startsWith('workspace:') && scope.length > 'workspace:'.length) return scope;
  fail('INVALID_INPUT', 'scope must be "personal" or "workspace:<id>"');
}

export function workspaceScope(workspaceId) {
  const id = assertString(workspaceId, 'workspaceId', {max: 500});
  return `workspace:${encodeURIComponent(id)}`;
}

export function assertKind(kind) {
  if (!MEMORY_KINDS.includes(kind)) fail('INVALID_INPUT', `kind must be one of ${MEMORY_KINDS.join(', ')}`);
  return kind;
}

export function assertText(text) {
  const value = assertString(text, 'text', {max: MAX_STATEMENT_LENGTH});
  // A memory is displayed as one quoted data item. Control characters are not useful
  // content and make source links, logs, and terminal review misleading.
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) {
    fail('INVALID_INPUT', 'text contains control characters other than whitespace');
  }
  return value;
}

export function assertTimestamp(value, name) {
  if (!Number.isFinite(value) || value < 0) fail('INVALID_INPUT', `${name} must be a non-negative finite timestamp`);
  return Math.trunc(value);
}

export function jsonClone(value) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    fail('INVALID_INPUT', 'value must be JSON serializable');
  }
}

export function normalizeSource(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    fail('INVALID_INPUT', 'source must be an object');
  }
  const value = jsonClone(source);
  if (typeof value.kind !== 'string' || !value.kind) fail('INVALID_INPUT', 'source.kind is required');
  for (const field of ['sessionId', 'quote', 'actor']) {
    if (value[field] !== undefined && value[field] !== null && typeof value[field] !== 'string') {
      fail('INVALID_INPUT', `source.${field} must be a string when present`);
    }
  }
  for (const field of ['seq', 'turn']) {
    if (value[field] !== undefined && value[field] !== null && !Number.isInteger(value[field])) {
      fail('INVALID_INPUT', `source.${field} must be an integer when present`);
    }
  }
  return value;
}

export function stableId(prefix, key) {
  const digest = createHash('sha256').update(String(key)).digest('hex').slice(0, 24);
  return `${prefix}_${digest}`;
}

export function revisionKey(id, revision) {
  // Storage-domain keys are path segments for per-record JSON backends.
  return `${id}__${String(revision).padStart(8, '0')}`;
}

export function parseRevisionKey(key) {
  const at = key.lastIndexOf('__');
  if (at < 1) return null;
  const revision = Number(key.slice(at + 1));
  return Number.isInteger(revision) ? {id: key.slice(0, at), revision} : null;
}

export function createIds() {
  return {
    memory: () => `mem_${randomUUID()}`,
    candidate: () => `cand_${randomUUID()}`,
    write: () => `write_${randomUUID()}`,
  };
}

export function sourceText(source) {
  if (!source || typeof source !== 'object') return '';
  return typeof source.quote === 'string' ? source.quote : '';
}
