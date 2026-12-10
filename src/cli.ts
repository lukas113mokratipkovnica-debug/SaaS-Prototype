import { parseArgs } from 'node:util';
import { readFile,stat } from 'node:fs/promises';
import { Intelligence } from './intelligence.ts';
import { providerFromEnv } from './provider.ts';
import { scopeId, clean, candidate, parseJsonl, GLOBAL } from './domain.ts';
import { answer } from './model.ts';
const help=`CIC — local Founder-operated learning prototype
Usage: npm run cic -- [--scope WORKSPACE] COMMAND [OPTIONS]
  init
  learn --topic TEXT --content TEXT --source TEXT --license TEXT
  import-jsonl FILE
  pending | stats
  approve ID --reviewer NAME --note TEXT
  reject ID --reviewer NAME --note TEXT
  revoke ID --reviewer NAME --note TEXT
  ask QUESTION [--model OLLAMA_MODEL]
  think QUESTION [--no-review]
  gaps | resolve-gap KEY --record ID
  index [--limit N]
  teach-intent --text TEXT --label LABEL --split train|test
  classify TEXT
  evaluate
  rate INTERACTION_ID --outcome success|failure --lesson TEXT
  feedback --question TEXT --outcome success|failure --lesson TEXT
Default scope: global. Only run this CLI as a trusted local operator.`;
async function main(){
  const {values:v,positionals:p}=parseArgs({allowPositionals:true,options:{scope:{type:'string',default:GLOBAL},topic:{type:'string'},content:{type:'string'},source:{type:'string'},license:{type:'string'},reviewer:{type:'string'},note:{type:'string'},model:{type:'string'},question:{type:'string'},outcome:{type:'string'},lesson:{type:'string'},help:{type:'boolean'},review:{type:'boolean'},'no-review':{type:'boolean'},record:{type:'string'},limit:{type:'string'},text:{type:'string'},label:{type:'string'},split:{type:'string'}}});
  const [cmd,arg]=p;
  if(v.review&&v['no-review'])throw new Error('Choose either --review or --no-review');
  if(v.help||!cmd){console.log(help);return;}
  const oneArg=['import-jsonl','approve','reject','revoke','ask','think','classify','rate','resolve-gap'].includes(cmd);
  if(!['init','learn','import-jsonl','pending','stats','approve','reject','revoke','ask','feedback','think','index','teach-intent','classify','evaluate','rate','gaps','resolve-gap'].includes(cmd)||p.length!==(oneArg?2:1))throw new Error('Invalid command or arguments; use --help');
  const scope=scopeId(v.scope);const cic=new Intelligence(clean(process.env.DATABASE_URL,'DATABASE_URL',4000));
  try {
    let result:unknown;
    switch(cmd){
      case 'init':await cic.init();result={status:'initialized'};break;
      case 'learn':result={candidate_id:await cic.stage(scope,candidate(v)),status:'staged or already exists'};break;
      case 'import-jsonl':{if((await stat(arg)).size>16*1024*1024)throw new Error('Import limit: 16 MiB');result={processed:await cic.importBatch(scope,parseJsonl(await readFile(arg,'utf8'))),status:'not automatically approved'};break;}
      case 'pending':result=await cic.pending(scope);break;
      case 'stats':result=await cic.stats(scope);break;
      case 'approve':case 'reject':case 'revoke':await cic.review(scope,arg,cmd,clean(v.reviewer,'reviewer',100),clean(v.note,'note',2000));result={record_id:arg,decision:cmd};break;
      case 'ask':result=await answer(arg,await cic.search(scope,arg),v.model||process.env.OLLAMA_MODEL||undefined);break;
      case 'think':result=await cic.think(scope,arg,providerFromEnv(),!v['no-review']);break;
      case 'gaps':result=await cic.gaps(scope);break;
      case 'resolve-gap':result=await cic.resolveGap(scope,arg,clean(v.record,'record',36));break;
      case 'index':{const p=providerFromEnv();if(!p)throw new Error('Configure CIC_PROVIDER');result=await cic.index(scope,p,Number(v.limit??20));break;}
      case 'teach-intent':result=await cic.teachIntent(scope,clean(v.text,'text',2000),clean(v.label,'label',80),clean(v.split,'split',10));break;
      case 'classify':result=await cic.classify(scope,arg);break;
      case 'evaluate':result=await cic.evaluate(scope);break;
      case 'rate':result=await cic.rate(scope,arg,clean(v.outcome,'outcome',20),clean(v.lesson,'lesson'));break;
      case 'feedback':result={candidate_id:await cic.feedback(scope,clean(v.question,'question',2000),clean(v.outcome,'outcome',20),clean(v.lesson,'lesson'))};break;
    }
    console.log(JSON.stringify(result,null,2));
  }finally{await cic.close();}
}
main().catch(e=>{console.error(`Error: ${e instanceof Error?e.message:'Unknown error'}`);process.exitCode=1;});
