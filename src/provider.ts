import { clean } from './domain.ts';
export interface Provider {
  identity: string;
  remote?: boolean;
  allowPrivate?: boolean;
  embeddingIdentity?: string;
  chat(system: string, input: unknown): Promise<string>;
  embed?(text: string): Promise<number[]>;
}
export function vector(value: unknown): number[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 4096 || value.some(x=>typeof x!=='number'||!Number.isFinite(x)||Math.abs(x)>1e10) || !value.some(x=>x!==0)) throw new Error('Invalid embedding');
  return value;
}
async function post(url: URL, payload: unknown, key?: string): Promise<any> {
  const res = await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(120000),headers:{'Content-Type':'application/json',...(key?{Authorization:`Bearer ${key}`}:{})},body:JSON.stringify(payload)});
  if(!res.ok || !res.body) throw new Error(`Model request failed: HTTP ${res.status}`);
  const reader=res.body.getReader();const chunks:Uint8Array[]=[];let size=0;
  try {while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4_000_000)throw new Error('Model response exceeds limit');chunks.push(value);}}
  finally {await reader.cancel();}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export function providerFromEnv(env:NodeJS.ProcessEnv=process.env):Provider|undefined {
  const kind=env.CIC_PROVIDER??'none';if(kind==='none')return;
  if(kind!=='ollama'&&kind!=='openai-compatible')throw new Error('Invalid CIC_PROVIDER');
  const local=kind==='ollama';const base=new URL(local?'http://127.0.0.1:11434/':clean(env.CIC_API_BASE,'CIC_API_BASE',2000).replace(/\/+$/,'')+'/');
  if(!local && (base.protocol!=='https:'||base.username||base.password||base.search||base.hash||env.CIC_ALLOW_REMOTE!=='yes'))throw new Error('Remote provider requires HTTPS and CIC_ALLOW_REMOTE=yes');
  const key=local?undefined:clean(env.CIC_API_KEY,'CIC_API_KEY',4000);
  const model=clean(env.CIC_MODEL,'CIC_MODEL',200), embedding=env.CIC_EMBED_MODEL?.trim();
  const identity=`${kind}:${base.origin}${base.pathname}:${model}`;
  const p:Provider={identity,remote:!local,allowPrivate:env.CIC_ALLOW_PRIVATE_REMOTE==='yes',async chat(system,input){
    const messages=[{role:'system',content:system},{role:'user',content:JSON.stringify(input)}];
    const r=await post(new URL(local?'api/chat':'chat/completions',base),local?{model,messages,stream:false,options:{temperature:0.1,num_predict:1200}}:{model,messages,temperature:0.1,max_tokens:1200},key);
    return clean(local?r?.message?.content:r?.choices?.[0]?.message?.content,'model output',32000);
  }};
  if(embedding){p.embeddingIdentity=`${kind}:${base.origin}${base.pathname}:${embedding}`;p.embed=async text=>{const input=clean(text,'embedding input',20000);const r=await post(new URL(local?'api/embed':'embeddings',base),{model:embedding,input},key);return vector(local?r?.embeddings?.[0]:r?.data?.[0]?.embedding);};}
  return p;
}
