import test from 'node:test';
import assert from 'node:assert/strict';
import { evidenceFor,parseGrounded,groundedAnswer,isKnowledgeGap } from '../src/grounding.ts';
import { questionKey } from '../src/gaps.ts';
import { assertProviderScope } from '../src/privacy.ts';
import type { Provider } from '../src/provider.ts';
import type { Knowledge } from '../src/domain.ts';
const record:Knowledge={id:'record-1',scope:'global',status:'approved',topic:'Inventory',content:'Forecast demand using historical sales.',source:'fixture',license:'internal'};
const refs=evidenceFor('forecast demand',[record]);
const valid=JSON.stringify({status:'answered',claims:[{text:'Use historical sales to forecast demand.',citations:[{id:record.id,quote:'Forecast demand using historical sales.'}]}]});
function provider(raw=valid, verdict='supported'):Provider{return {identity:'test',chat:async system=>system.startsWith('Review')?JSON.stringify({verdict,reason:'fixture'}):raw};}
test('valid exact citations accepted',()=>assert.equal(parseGrounded(valid,refs).claims.length,1));
test('fabricated references and quotes rejected',()=>{assert.throws(()=>parseGrounded(valid.replace('record-1','record-2'),refs));assert.throws(()=>parseGrounded(valid.replace('Forecast demand using historical sales.','Invented evidence.'),refs));});
test('empty citations and unsupported claim formats rejected',()=>{assert.throws(()=>parseGrounded('{"status":"answered","claims":[{"text":"fake","citations":[]}]}',refs));assert.throws(()=>parseGrounded('{"status":"insufficient_evidence","claims":[{}]}',refs));});
test('passages search beyond first 3000 chars',()=>{const content='ordinary data '.repeat(400)+' Forecast demand using historical sales.';assert.match(evidenceFor('forecast demand',[{...record,content}])[0].content,/Forecast demand/);});
test('pending and revoked records never become evidence',()=>assert.deepEqual(evidenceFor('forecast',[{...record,status:'pending'},{...record,status:'revoked'}]),[]));
test('successful response is cited and reviewed',async()=>{const result=await groundedAnswer('forecast?',refs,provider());assert.equal(result.status,'answered');assert.match(result.answer,/\[record-1\]/);assert.equal(result.assessment?.verdict,'supported');});
test('critic rejects otherwise real citations',async()=>{const result=await groundedAnswer('forecast?',refs,provider(valid,'unsupported'));assert.equal(result.status,'review_rejected');assert.deepEqual(result.claims,[]);});
test('malformed reviewer fails closed',async()=>assert.equal((await groundedAnswer('forecast?',refs,{identity:'test',chat:async system=>system.startsWith('Review')?'bad json':valid})).status,'review_rejected'));
test('model abstention and malformed output tracked',async()=>{assert.equal((await groundedAnswer('forecast?',refs,provider('{"status":"insufficient_evidence","claims":[]}'))).status,'insufficient_evidence');assert.equal((await groundedAnswer('forecast?',refs,provider('nonsense'))).status,'invalid_output');});
test('provider outage is not a knowledge gap',async()=>{const result=await groundedAnswer('forecast?',refs,{identity:'test',chat:async()=>{throw new Error('offline');}});assert.equal(result.status,'provider_error');assert.equal(isKnowledgeGap(result.status),false);});
test('empty evidence makes no external calls',async()=>{let calls=0;const p={identity:'test',chat:async()=>{calls++;return valid;}};assert.equal((await groundedAnswer('forecast?',[],p)).status,'no_evidence');assert.equal(calls,0);assert.equal(isKnowledgeGap('no_evidence'),true);});
test('retrieval-only and explicit reviewer opt-out',async()=>{assert.equal((await groundedAnswer('forecast?',refs)).status,'retrieval_only');assert.equal((await groundedAnswer('forecast?',refs,provider(valid,'unsupported'),false)).status,'answered');});
test('gap key canonicalizes unicode, case and whitespace',()=>{assert.equal(questionKey('  ＨＥＬＬＯ  World  '),questionKey('hello world'));assert.notEqual(questionKey('hello'),questionKey('world'));});
test('remote providers cannot access private scopes by default',()=>{const p={...provider(),remote:true};assert.throws(()=>assertProviderScope('tenant',p));assert.doesNotThrow(()=>assertProviderScope('global',p));assert.doesNotThrow(()=>assertProviderScope('tenant',{...p,allowPrivate:true}));});

import { selectIntent,evaluateSelective } from '../src/learning.ts';
test('ambiguous intent abstains instead of choosing arbitrarily',()=>{assert.equal(selectIntent([{label:'a',probability:0.51},{label:'b',probability:0.49}]).label,null);assert.equal(selectIntent([{label:'a',probability:0.9},{label:'b',probability:0.1}]).label,'a');});
test('selective evaluation reports coverage separately from accuracy',()=>{const training=[{text:'invoice invoice payment',label:'finance'},{text:'truck truck delivery',label:'logistics'}];const stats=evaluateSelective(training,[{text:'invoice invoice',label:'finance'},{text:'unknown',label:'finance'}]);assert.equal(stats.coverage,0.5);assert.equal(stats.accuracyWhenAccepted,1);});
import { rank,rarityWeight,lexiconSize } from '../src/lexicon.ts';
test('lexicon loads the frequency list and ranks by frequency',()=>{assert.equal(lexiconSize(),53373);assert.equal(rank('the'),1);assert.equal(rank('zzzz-not-a-word'),null);assert.ok(rarityWeight('the')<rarityWeight('consultant'));assert.ok(rarityWeight('consultant')<rarityWeight('zzzz-not-a-word'));});
test('passage selection prefers the rare question word over two common ones',()=>{
  const content='have make '+'x'.repeat(3000)+' backorders '+'y'.repeat(3000);
  const ev=evidenceFor('have make backorders',[{...record,id:'long',content}])[0];
  assert.ok(ev.content.includes('backorders'));
  assert.ok(!ev.content.includes('have make'));
});
