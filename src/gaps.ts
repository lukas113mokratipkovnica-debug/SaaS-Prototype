import { createHash } from 'node:crypto';
import { clean } from './domain.ts';
export function questionKey(question:string){
  const normalized=clean(question,'question',2000).normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
  return createHash('sha256').update(normalized).digest('hex');
}
