import {z} from 'zod';
import {RUN_PHASES,SAFE_CONFLICT} from '../core/organization-run.js';

const sourceSchema = z.record(z.string(), z.unknown());
const timestamp = z.number().int().nonnegative();

export const memoryRecordSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  scope: z.string().min(1),
  kind: z.enum(['fact', 'preference', 'instruction']),
  text: z.string().min(1),
  state: z.enum(['active', 'superseded', 'retracted']),
  revision: z.number().int().positive(),
  promptEligible: z.boolean(),
  validFrom: timestamp,
  validTo: timestamp.nullable(),
  source: sourceSchema,
  candidateId: z.string().nullable(),
  writeId: z.string().nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
}).strict();

export const memoryCandidateSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  scope: z.string().min(1),
  kind: z.enum(['fact', 'preference']),
  text: z.string().min(1),
  targetId: z.string().min(1).nullable(),
  state: z.enum(['pending', 'confirmed', 'rejected']),
  source: sourceSchema,
  createdAt: timestamp,
  updatedAt: timestamp,
  decidedAt: timestamp.nullable(),
  memoryId: z.string().nullable(),
}).strict();

export const memoryWriteSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  scope: z.string().min(1),
  kind: z.enum(['fact', 'preference']),
  text: z.string().min(1),
  targetId: z.string().min(1).nullable(),
  state: z.enum(['queued', 'applied', 'discarded']),
  source: sourceSchema,
  createdAt: timestamp,
  updatedAt: timestamp,
  memoryId: z.string().nullable(),
  revision: z.number().int().positive().nullable(),
}).strict();

export const memoryBindingSchema = z.object({
  schemaVersion: z.literal(1),
  sessionId: z.string().min(1),
  scope: z.string().min(1),
  source: z.string(),
  createdAt: timestamp,
  updatedAt: timestamp,
}).strict();

const conflictSchema=z.object({ids:z.array(z.string().min(1)).min(2).max(64),reason:z.literal(SAFE_CONFLICT)}).strict();
const runSchema=z.object({
  ledgerVersion:z.literal(1),scope:z.string().min(1),startedAt:timestamp,updatedAt:timestamp,finishedAt:timestamp.nullable(),
  phase:z.enum(RUN_PHASES),dispatch:z.enum(['not-started','attempted','unknown']),code:z.string().max(80).nullable(),
  diagnostic:z.string().max(200),changed:z.number().int().nonnegative().max(64).nullable(),
  unresolved:z.array(conflictSchema).max(64),checkpointPending:z.boolean(),inputCount:z.number().int().nonnegative().nullable(),
  dispatchAt:timestamp.nullable(),responseAt:timestamp.nullable(),commitStartedAt:timestamp.nullable(),failedPhase:z.enum(['preparing','calling','validating','committing']).nullable(),
}).strict();
const legacyRunSchema=z.object({scope:z.string(),startedAt:timestamp}).strict();
const receiptSchema=z.object({requestId:z.string().min(12).max(64),run:runSchema}).strict();

const chatToolName=z.enum(['vox_memory_search','vox_history_search']);
const chatNames=z.array(chatToolName).max(2).refine(names=>new Set(names).size===names.length,'Duplicate chat tool name');
const chatFingerprint=z.string().regex(/^[0-9a-f]{64}$/u);
const chatToolConfigSchema=z.object({
  version:z.literal(1),stage:z.enum(['pending','complete','needs-recovery']),profileIdentity:chatFingerprint,
  owned:chatNames,before:chatFingerprint,after:chatFingerprint,beforeOwned:chatNames,afterOwned:chatNames,
  operation:z.enum(['enable','disable']),updatedAt:timestamp,nonce:z.string().min(1).max(64),errorCode:z.string().max(80).optional(),
}).strict();

export const memoryDomainSpec = {
  name: 'vox_memory',
  version: 5,
  compatibleVersions: [1,2,3,4],
  layout: 'per-record',
  tables: {
    records: {valueSchema: memoryRecordSchema},
    revisions: {valueSchema: memoryRecordSchema},
    candidates: {valueSchema: memoryCandidateSchema},
    writes: {valueSchema: memoryWriteSchema},
    bindings: {valueSchema: memoryBindingSchema},
    runs: {valueSchema:z.union([runSchema,legacyRunSchema])},
    grants: {valueSchema: z.object({scope:z.string(), sourceId:z.string(), workspace:z.string().nullable(), cwd:z.string().nullable(), grantedAt:timestamp,enabled:z.boolean().optional(),mode:z.enum(['manual','default']).optional(),grantVersion:z.string().min(1).optional()}).strict()},
    receivers: {valueSchema:z.object({enabled:z.boolean(),scope:z.string().min(1),epoch:z.string().min(1),fromSeq:z.number().int().nonnegative(),everEnabled:z.boolean(),changedAt:timestamp}).strict()},
    listenerprefs: {valueSchema:z.object({name:z.string().min(1).max(80)}).strict()},
    chattoolconfig: {valueSchema:chatToolConfigSchema},
    maintenance: {valueSchema: z.object({scope:z.string(), rows:z.array(z.object({table:z.enum(['records','revisions']), key:z.string(), value:memoryRecordSchema}).strict()),receipt:receiptSchema.optional()}).strict()},
    forgotten: {valueSchema:z.object({deletedAt:timestamp}).strict()},
  },
};