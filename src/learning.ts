import { clean } from './domain.ts';
// Multinomial Naive Bayes: actual fitted statistical parameters, not an LLM.
export type Example={text:string;label:string};
export type Prediction={label:string;probability:number};
export function tokens(text:string):string[]{return (text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)??[]).slice(0,256);}
export function fit(examples:Example[]){
  const classes=new Map<string,{documents:number;total:number;counts:Map<string,number>}>();const vocabulary=new Set<string>();
  for(const ex of examples){const label=clean(ex.label,'label',80);const words=tokens(clean(ex.text,'training text',2000));if(!words.length)continue;
    const c=classes.get(label)??{documents:0,total:0,counts:new Map<string,number>()};c.documents++;for(const word of words){vocabulary.add(word);c.total++;c.counts.set(word,(c.counts.get(word)??0)+1);}classes.set(label,c);}
  const count=[...classes.values()].reduce((s,c)=>s+c.documents,0);
  return {documents:count,vocabularySize:vocabulary.size,predict(text:string):Prediction[]{
    const words=tokens(clean(text,'classification input',2000)).filter(w=>vocabulary.has(w));if(!words.length||classes.size<2)return [];
    const raw=[...classes].map(([label,c])=>({label,score:Math.log(c.documents/count)+words.reduce((s,w)=>s+Math.log(((c.counts.get(w)??0)+1)/(c.total+vocabulary.size)),0)}));
    const max=Math.max(...raw.map(x=>x.score));const total=raw.reduce((s,x)=>s+Math.exp(x.score-max),0);
    return raw.map(x=>({label:x.label,probability:Math.exp(x.score-max)/total})).sort((a,b)=>b.probability-a.probability||a.label.localeCompare(b.label));
  }};
}
export function evaluate(training:Example[],holdout:Example[]){const model=fit(training);let correct=0,abstained=0;for(const e of holdout){const p=model.predict(e.text)[0];if(!p)abstained++;else if(p.label===e.label)correct++;}return {training:training.length,tested:holdout.length,correct,abstained,accuracy:holdout.length?correct/holdout.length:null};}

/** Conservative routing metadata. Scores are heuristic, not calibrated probabilities. */
export function selectIntent(predictions:Prediction[],minProbability=0.65,minMargin=0.15){
  const first=predictions[0],second=predictions[1];
  if(!first||!second||first.probability<minProbability||first.probability-second.probability<minMargin)return {label:null,abstained:true};
  return {label:first.label,abstained:false};
}
export function evaluateSelective(training:Example[],holdout:Example[]){
  const model=fit(training);let accepted=0,correct=0;
  for(const e of holdout){const selection=selectIntent(model.predict(e.text));if(!selection.abstained){accepted++;if(selection.label===e.label)correct++;}}
  return {tested:holdout.length,accepted,correct,coverage:holdout.length?accepted/holdout.length:null,accuracyWhenAccepted:accepted?correct/accepted:null};
}
