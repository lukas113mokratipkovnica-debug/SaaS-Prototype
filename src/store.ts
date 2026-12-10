import pg from 'pg';
import type { Pool, PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { GLOBAL, candidate, clean, digest, scopeId, searchTerms, transition, uuid, outcomeValue } from './domain.ts';
import type { Candidate, Decision, Knowledge } from './domain.ts';
export class CIC {
  protected pool: Pool;
  constructor(connectionString: string) {
    this.pool = new pg.Pool({connectionString, max:5, connectionTimeoutMillis:5000, statement_timeout:30000, idle_in_transaction_session_timeout:30000});
  }
  async close() { await this.pool.end(); }
  protected async tx<T>(fn: (client:PoolClient)=>Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let broken = false;
    try { await client.query('BEGIN'); const result = await fn(client); await client.query('COMMIT'); return result; }
    catch (error) { try { await client.query('ROLLBACK'); } catch { broken = true; } throw error; }
    finally { client.release(broken); }
  }
  async init() {
    const sql = await readFile(new URL('../sql/001_init.sql',import.meta.url),'utf8');
    await this.tx(async c=>{await c.query('SELECT pg_advisory_xact_lock(61906001)'); await c.query(sql); await c.query(await readFile(new URL('../sql/002_intelligence.sql',import.meta.url),'utf8')); await c.query(await readFile(new URL('../sql/003_grounding.sql',import.meta.url),'utf8'));});
  }
  private async audit(c:PoolClient, action:string, scope:string, id:string, detail:object) {
    await c.query('INSERT INTO cic.audit(action,scope,record_id,detail) VALUES($1,$2,$3,$4::jsonb)',[action,scope,id,JSON.stringify(detail)]);
  }
  protected async stageTx(c:PoolClient, scope:string, raw:Candidate):Promise<string> {
    const v=candidate(raw); const hash=digest(v); const id=randomUUID();
    const inserted=await c.query<{id:string}>(`INSERT INTO cic.knowledge(id,scope,topic,content,source,license,digest)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(scope,digest) DO NOTHING RETURNING id`,[id,scope,v.topic,v.content,v.source,v.license,hash]);
    if(inserted.rows.length) {await this.audit(c,'stage',scope,id,{status:'pending'});return id;}
    const existing=await c.query<{id:string}>('SELECT id FROM cic.knowledge WHERE scope=$1 AND digest=$2',[scope,hash]);
    if(!existing.rows[0]) throw new Error('Concurrent record removal; retry');
    return existing.rows[0].id;
  }
  async stage(scope:string, v:Candidate) {return this.tx(c=>this.stageTx(c,scopeId(scope),v));}
  async importBatch(scope:string, records:Candidate[]) {
    scope=scopeId(scope); if(records.length>10000) throw new Error('Batch limit: 10000 records');
    const checked=records.map(candidate);
    return this.tx(async c=>{for(const v of checked) await this.stageTx(c,scope,v);return checked.length;});
  }
  async review(scope:string, id:string, decision:Decision, reviewer:string, note:string) {
    scope=scopeId(scope);id=uuid(id);reviewer=clean(reviewer,'reviewer',100);note=clean(note,'note',2000);
    const [before,after]=transition(decision);
    await this.tx(async c=>{
      const changed=await c.query(`UPDATE cic.knowledge SET status=$1,reviewed_at=now(),reviewer=$2,review_note=$3
        WHERE id=$4 AND scope=$5 AND status=$6 RETURNING id`,[after,reviewer,note,id,scope,before]);
      if(!changed.rowCount) throw new Error('Record not found in scope or invalid status transition');
      await this.audit(c,decision,scope,id,{reviewer,note,before,after});
    });
  }
  async search(scope:string, query:string, limit=5):Promise<Knowledge[]> {
    scope=scopeId(scope);const terms=searchTerms(query); if(!terms) return [];
    if(!Number.isInteger(limit)||limit<1||limit>10) throw new Error('Search limit must be 1–10');
    const r=await this.pool.query<Knowledge>(`WITH q AS (SELECT websearch_to_tsquery('english',$1) AS term)
      SELECT id,scope,topic,content,source,license,status FROM cic.knowledge CROSS JOIN q
      WHERE scope IN ($2,$3) AND status='approved' AND search_vector @@ q.term
      ORDER BY ts_rank_cd(search_vector,q.term) DESC,id LIMIT $4`,[terms,GLOBAL,scope,limit]);
    return r.rows;
  }
  async pending(scope:string) {
    return (await this.pool.query(`SELECT id,scope,topic,content,source,license,status,created_at FROM cic.knowledge WHERE scope=$1 AND status='pending' ORDER BY created_at,id LIMIT 100`,[scopeId(scope)])).rows;
  }
  async stats(scope:string) {
    const r=await this.pool.query<{status:string;count:number}>('SELECT status,count(*)::int AS count FROM cic.knowledge WHERE scope=$1 GROUP BY status',[scopeId(scope)]);
    return Object.fromEntries(r.rows.map(x=>[x.status,x.count]));
  }
  async feedback(scope:string, question:string, outcome:string, lesson:string) {
    scope=scopeId(scope);question=clean(question,'question',2000);lesson=clean(lesson,'lesson');const result=outcomeValue(outcome);
    return this.tx(async c=>{
      const id=randomUUID();const candidateId=await this.stageTx(c,scope,{topic:'Operational lesson',content:lesson,source:`feedback:${id}`,license:'internal-review-required'});
      await c.query('INSERT INTO cic.feedback(id,scope,question,outcome,lesson,candidate_id) VALUES($1,$2,$3,$4,$5,$6)',[id,scope,question,result,lesson,candidateId]);
      await this.audit(c,'feedback',scope,candidateId,{outcome:result});return candidateId;
    });
  }
}
