import {z} from 'zod';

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

export const memoryDomainSpec = {
  name: 'vox_memory',
  version: 2,
  compatibleVersions: [1],
  layout: 'per-record',
  tables: {
    records: {valueSchema: memoryRecordSchema},
    revisions: {valueSchema: memoryRecordSchema},
    candidates: {valueSchema: memoryCandidateSchema},
    writes: {valueSchema: memoryWriteSchema},
    bindings: {valueSchema: memoryBindingSchema},
    runs: {valueSchema:z.object({scope:z.string(),startedAt:timestamp}).strict()},
    grants: {valueSchema: z.object({scope:z.string(), sourceId:z.string(), workspace:z.string().nullable(), cwd:z.string().nullable(), grantedAt:timestamp}).strict()},
    maintenance: {valueSchema: z.object({scope:z.string(), rows:z.array(z.object({table:z.enum(['records','revisions']), key:z.string(), value:memoryRecordSchema}).strict())}).strict()},
    forgotten: {valueSchema:z.object({deletedAt:timestamp}).strict()},
  },
};
