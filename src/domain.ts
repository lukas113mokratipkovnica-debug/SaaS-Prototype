import { createHash } from 'node:crypto';
export const GLOBAL = 'global';
export type Status = 'pending' | 'approved' | 'rejected' | 'revoked';
export type Decision = 'approve' | 'reject' | 'revoke';
export type Outcome = 'success' | 'failure';
export interface Candidate { topic: string; content: string; source: string; license: string }
export interface Knowledge extends Candidate { id: string; scope: string; status: Status }
export function clean(value: unknown, name: string, limit = 16000): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || value.includes('\0')) {
    throw new Error(`${name} must be a nonempty string of at most ${limit} characters without NUL`);
  }
  return value.trim();
}
export function scopeId(value: unknown): string {
  const scope = clean(value, 'scope', 100);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(scope)) throw new Error('Invalid scope');
  return scope;
}
export function uuid(value: unknown): string {
  const id = clean(value, 'record ID', 36);
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) throw new Error('Invalid record ID');
  return id;
}
export function candidate(value: unknown): Candidate {
  if (!value || typeof value !== 'object') throw new Error('Expected a knowledge record');
  const v = value as Record<string,unknown>;
  return { topic: clean(v.topic,'topic',200), content: clean(v.content,'content'), source: clean(v.source,'source',2000), license: clean(v.license,'license',200) };
}
export function digest(value: Candidate): string {
  const v = candidate(value);
  return createHash('sha256').update(JSON.stringify([v.topic,v.content,v.source,v.license])).digest('hex');
}
export function transition(decision: string): [Status, Status] {
  switch(decision) {
    case 'approve': return ['pending','approved'];
    case 'reject': return ['pending','rejected'];
    case 'revoke': return ['approved','revoked'];
    default: throw new Error('Invalid review decision');
  }
}
export function searchTerms(value: unknown): string {
  const query = clean(value,'query',2000);
  return [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].slice(0,24).join(' OR ');
}
export function outcomeValue(value: unknown): Outcome {
  if (value !== 'success' && value !== 'failure') throw new Error('Invalid feedback outcome');
  return value;
}
export function parseJsonl(input: string): Candidate[] {
  if (Buffer.byteLength(input) > 16 * 1024 * 1024) throw new Error('Import limit: 16 MiB');
  const lines = input.split(/\r?\n/).filter(line=>line.trim());
  if (lines.length > 10000) throw new Error('Batch limit: 10000 records');
  return lines.map((line,i)=>{try { return candidate(JSON.parse(line)); } catch {throw new Error(`Invalid record at nonempty line ${i+1}`);} });
}
