import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CIC } from '../src/store.ts';
const url=process.env.TEST_DATABASE_URL;
test('PostgreSQL knowledge lifecycle, isolation, deduplication and feedback',{skip:!url},async()=>{
  const c=new CIC(url!);const a='test_'+randomUUID();const b='test_'+randomUUID();const word='token'+randomUUID().replaceAll('-','');
  const input={topic:word,content:'Example lesson '+word,source:'Integration test',license:'Internal'};
  try{
    await c.init();
    const [id,duplicate]=await Promise.all([c.stage(a,input),c.stage(a,input)]);
    assert.equal(id,duplicate);assert.equal((await c.search(a,word)).length,0);
    await assert.rejects(c.review(b,id,'approve','Founder','Review'));
    await c.review(a,id,'approve','Founder','Review');
    assert.equal((await c.search(a,word))[0]?.id,id);assert.equal((await c.search(b,word)).length,0);
    await assert.rejects(c.review(a,id,'approve','Founder','Duplicate approval'));
    await c.review(a,id,'revoke','Founder','Withdrawal');assert.equal((await c.search(a,word)).length,0);
    const rejected=await c.stage(a,{...input,content:'Another '+word});await c.review(a,rejected,'reject','Founder','Rejected');
    const feedback=await c.feedback(a,'question','failure','Retry safely '+word);assert.ok((await c.pending(a)).some(r=>r.id===feedback));
    assert.equal((await c.stats(a)).revoked,1);
    await assert.rejects(c.importBatch(a,[input,{...input,source:''}]));
    const reopened=new CIC(url!);try{assert.ok((await reopened.pending(a)).some(r=>r.id===feedback));}finally{await reopened.close();}
  }finally{await c.close();}
});
import { Intelligence } from '../src/intelligence.ts';
import type { Provider } from '../src/provider.ts';
test('Advanced lifecycle: vectors, intent model, review and feedback isolation',{skip:!url},async()=>{
 const c=new Intelligence(url!);const a='test_'+randomUUID(),b='test_'+randomUUID();const token='secret'+randomUUID().replaceAll('-','');
 const provider:Provider={identity:'test-chat:'+token,embeddingIdentity:'test-embedding:'+token,embed:async()=>[1,0,0],chat:async (system,input)=>system.startsWith('Review')?'{"verdict":"supported","reason":"Fixture only"}':JSON.stringify({status:'answered',claims:[{text:'Private knowledge',citations:[{id:(input as {references:{id:string}[]}).references[0].id,quote:'Private knowledge'}]}]})};
 try {await c.init();const id=await c.stage(a,{topic:token,content:'Private knowledge',source:'fixture',license:'internal'});
 assert.equal((await c.index(a,provider)).indexed,0);await c.review(a,id,'approve','Founder','fixture');assert.equal((await c.index(a,provider)).indexed,1);assert.equal((await c.retrieve(a,'different words',provider))[0]?.id,id);assert.ok(!(await c.retrieve(b,'different words',provider)).some(r=>r.id===id));
 await c.teachIntent(a,'invoice payment','finance','train');await c.teachIntent(a,'delivery route','logistics','train');await c.teachIntent(a,'invoice balance','finance','test');await assert.rejects(c.teachIntent(a,'invoice payment','finance','test'));assert.equal((await c.classify(a,'invoice'))?.predictions[0]?.label,'finance');assert.equal((await c.evaluate(a)).accuracy,1);assert.deepEqual((await c.classify(b,'invoice')).predictions,[]);
 const result=await c.think(a,token,provider,true);assert.equal(result.assessment?.verdict,'supported');assert.equal(result.status,'answered');await assert.rejects(c.rate(b,result.interactionId,'failure','wrong scope'));const rated=await c.rate(a,result.interactionId,'failure','New approved lesson needed');assert.ok((await c.pending(a)).some(r=>r.id===rated.candidateId));await assert.rejects(c.rate(a,result.interactionId,'success','duplicate'));const gaps=await c.gaps(a);assert.ok(gaps.some(g=>g.question===token));assert.ok(!(await c.gaps(b)).some(g=>g.question===token));await assert.rejects(c.resolveGap(b,gaps[0].question_key,id));await c.resolveGap(a,gaps[0].question_key,id);assert.equal((await c.gaps(a)).length,0);await c.review(a,id,'revoke','Founder','fixture');assert.ok(!(await c.retrieve(a,token,provider)).some(r=>r.id===id));
 }finally{await c.close();}
});
