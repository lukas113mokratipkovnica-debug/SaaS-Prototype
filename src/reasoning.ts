import { clean } from './domain.ts';
import type { Knowledge } from './domain.ts';
export function fuse<T extends {id:string}>(lexical:T[],semantic:T[],limit=5):T[]{
  const entries=new Map<string,{record:T;score:number}>();
  for(const list of [lexical,semantic]){const seen=new Set<string>();list.forEach((record,i)=>{if(seen.has(record.id))return;seen.add(record.id);const e=entries.get(record.id)??{record,score:0};e.score+=1/(60+i+1);entries.set(record.id,e);});}
  return [...entries.values()].sort((a,b)=>b.score-a.score||a.record.id.localeCompare(b.record.id)).slice(0,limit).map(x=>x.record);
}
export function references(records:Knowledge[]){return records.map(({id,topic,content,source})=>({id,topic,content:content.slice(0,3000),source}));}
export function decodeReview(raw:string){const value=JSON.parse(raw);if(!value||typeof value!=='object'||!['supported','uncertain','unsupported'].includes(value.verdict)||typeof value.reason!=='string')throw new Error('Invalid review format');return {verdict:value.verdict as string,reason:clean(value.reason,'review reason',2000)};}
