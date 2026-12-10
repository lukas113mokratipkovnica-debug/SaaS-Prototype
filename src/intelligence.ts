import { randomUUID } from 'node:crypto';
import { CIC } from './store.ts';
import { clean,scopeId,uuid,outcomeValue,GLOBAL,candidate } from './domain.ts';
import type { Knowledge } from './domain.ts';
import { fit,evaluate,selectIntent,evaluateSelective } from './learning.ts';
import type { Example } from './learning.ts';
import { vector } from './provider.ts';
import type { Provider } from './provider.ts';
import { fuse } from './reasoning.ts';
import { evidenceFor,groundedAnswer,isKnowledgeGap } from './grounding.ts';
import { questionKey } from './gaps.ts';
import type { PoolClient } from 'pg';
import { assertProviderScope } from './privacy.ts';
export class Intelligence extends CIC {
  async index(scope:string,p:Provider,limit=20){scope=scopeId(scope);assertProviderScope(scope,p);if(!p.embed||!p.embeddingIdentity)throw new Error('Configure an embedding model');if(!Number.isInteger(limit)||limit<1||limit>100)throw new Error('Index limit must be 1–100');
    const {rows}=await this.pool.query<Knowledge>(`SELECT k.id,k.scope,k.topic,k.content,k.source,k.license,k.status FROM cic.knowledge k WHERE k.scope=$1 AND k.status='approved' AND NOT EXISTS(SELECT 1 FROM cic.embeddings e WHERE e.scope=k.scope AND e.knowledge_id=k.id AND e.model=$2) ORDER BY k.created_at,k.id LIMIT $3`,[scope,p.embeddingIdentity,limit]);
    let indexed=0;for(const k of rows){const v=vector(await p.embed(`${k.topic}\n${k.content}`));const result=await this.pool.query(`INSERT INTO cic.embeddings(scope,knowledge_id,model,dimensions,embedding) SELECT scope,id,$3,$4,$5::vector FROM cic.knowledge WHERE scope=$1 AND id=$2 AND status='approved' ON CONFLICT DO NOTHING`,[scope,k.id,p.embeddingIdentity,v.length,JSON.stringify(v)]);indexed+=result.rowCount??0;}return {selected:rows.length,indexed};
  }
  async retrieveDetailed(scope:string,question:string,p?:Provider){
    scope=scopeId(scope);question=clean(question,'question',2000);assertProviderScope(scope,p);
    const lexical=await this.search(scope,question,10);
    if(!p?.embed||!p.embeddingIdentity)return {records:lexical.slice(0,5),mode:'lexical',warning:null};
    let v:number[];try{v=vector(await p.embed(question));}catch{return {records:lexical.slice(0,5),mode:'lexical',warning:'Embedding provider unavailable; lexical fallback used.'};}
    const {rows}=await this.pool.query<Knowledge>(`WITH ranked AS MATERIALIZED (
      SELECT k.id,k.scope,k.topic,k.content,k.source,k.license,k.status,
      CASE WHEN e.dimensions=$4 THEN e.embedding <=> $5::vector ELSE NULL END AS distance
      FROM cic.knowledge k JOIN cic.embeddings e ON e.scope=k.scope AND e.knowledge_id=k.id
      WHERE k.scope IN ($1,$2) AND k.status='approved' AND e.model=$3 AND e.dimensions=$4)
      SELECT id,scope,topic,content,source,license,status FROM ranked WHERE distance <= 0.65 ORDER BY distance,id LIMIT 10`,[scope,GLOBAL,p.embeddingIdentity,v.length,JSON.stringify(v)]);
    return {records:fuse(lexical,rows),mode:'hybrid',warning:null};
  }
  async retrieve(scope:string,question:string,p?:Provider){return (await this.retrieveDetailed(scope,question,p)).records;}
  async teachIntent(scope:string,text:string,label:string,split:string){scope=scopeId(scope);text=clean(text,'training text',2000).normalize('NFKC');label=clean(label,'label',80);if(!['train','test'].includes(split))throw new Error('Split must be train or test');const r=await this.pool.query(`INSERT INTO cic.intent_examples(id,scope,text,label,split) VALUES($1,$2,$3,$4,$5) ON CONFLICT(scope,text) DO NOTHING RETURNING id`,[randomUUID(),scope,text,label,split]);if(!r.rowCount)throw new Error('Example already exists in this scope (no train/test duplication)');return r.rows[0];}
  private async examples(scope:string,split:string):Promise<Example[]>{const {rows}=await this.pool.query<Example>('SELECT text,label FROM cic.intent_examples WHERE scope=$1 AND split=$2 ORDER BY created_at,id LIMIT 5001',[scopeId(scope),split]);if(rows.length>5000)throw new Error('Intent model prototype limit: 5000 examples per split');return rows;}
  async classify(scope:string,text:string){const model=fit(await this.examples(scope,'train'));const predictions=model.predict(text);return {trainingExamples:model.documents,vocabularySize:model.vocabularySize,predictions,selection:selectIntent(predictions)};}
  async evaluate(scope:string){const training=await this.examples(scope,'train'),holdout=await this.examples(scope,'test');return {...evaluate(training,holdout),selective:evaluateSelective(training,holdout)};}
  private async recordGap(c:PoolClient,scope:string,question:string,reason:string){
    await c.query(`INSERT INTO cic.knowledge_gaps(scope,question_key,question,reason) VALUES($1,$2,$3,$4)
      ON CONFLICT(scope,question_key) DO UPDATE SET occurrences=cic.knowledge_gaps.occurrences+1,
      last_seen=now(),reason=EXCLUDED.reason,resolved_at=NULL,resolution_id=NULL`,[scope,questionKey(question),question,reason]);
  }
  async gaps(scope:string){return (await this.pool.query(`SELECT question_key,question,reason,occurrences,first_seen,last_seen FROM cic.knowledge_gaps WHERE scope=$1 AND resolved_at IS NULL ORDER BY occurrences DESC,last_seen DESC LIMIT 100`,[scopeId(scope)])).rows;}
  async resolveGap(scope:string,key:string,recordId:string){
    scope=scopeId(scope);recordId=uuid(recordId);if(!/^[a-f0-9]{64}$/.test(key))throw new Error('Invalid gap key');
    return this.tx(async c=>{
      const approved=await c.query(`SELECT id FROM cic.knowledge WHERE id=$1 AND scope IN ($2,$3) AND status='approved' FOR SHARE`,[recordId,scope,GLOBAL]);
      if(!approved.rowCount)throw new Error('Resolution requires approved knowledge visible in this scope');
      const r=await c.query(`UPDATE cic.knowledge_gaps SET resolved_at=now(),resolution_id=$3 WHERE scope=$1 AND question_key=$2 AND resolved_at IS NULL`,[scope,key,recordId]);
      if(!r.rowCount)throw new Error('Open gap not found');return {status:'resolved',questionKey:key,recordId};
    });
  }
  async think(scope:string,question:string,p?:Provider,review=true){
    scope=scopeId(scope);question=clean(question,'question',2000);const retrieval=await this.retrieveDetailed(scope,question,p);
    const ref=evidenceFor(question,retrieval.records);const intent=await this.classify(scope,question);
    const result=await groundedAnswer(question,ref,p,review);const id=randomUUID();
    await this.tx(async c=>{
      await c.query(`INSERT INTO cic.interactions(id,scope,question,answer,provider,source_ids,answer_status,evidence,assessment)
      VALUES($1,$2,$3,$4,$5,$6::uuid[],$7,$8::jsonb,$9::jsonb)`,[id,scope,question,result.answer,p?.identity??'none',ref.map(r=>r.id),result.status,JSON.stringify(result.claims),result.assessment?JSON.stringify(result.assessment):null]);
      if(isKnowledgeGap(result.status))await this.recordGap(c,scope,question,result.status);
    });
    return {interactionId:id,...result,sources:ref,intent,retrieval:{mode:retrieval.mode,warning:retrieval.warning},warning:'Exact citations are checked mechanically; semantic support and model reviews remain fallible.'};
  }
  async rate(scope:string,id:string,outcome:string,lesson:string){scope=scopeId(scope);id=uuid(id);outcome=outcomeValue(outcome);lesson=clean(lesson,'lesson');return this.tx(async c=>{const r=await c.query<{question:string}>('SELECT question FROM cic.interactions WHERE scope=$1 AND id=$2 AND rating IS NULL FOR UPDATE',[scope,id]);if(!r.rowCount)throw new Error('Interaction missing or already rated');const candidateId=await this.stageTx(c,scope,candidate({topic:'Interaction lesson',content:lesson,source:`interaction:${id}`,license:'internal-review-required'}));await c.query('UPDATE cic.interactions SET rating=$1,lesson=$2,candidate_id=$3 WHERE scope=$4 AND id=$5',[outcome,lesson,candidateId,scope,id]);if(outcome==='failure')await this.recordGap(c,scope,r.rows[0].question,'negative_feedback');return {candidateId,status:'pending review'};});}
}
