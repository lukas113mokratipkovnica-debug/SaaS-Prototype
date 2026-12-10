import { GLOBAL } from './domain.ts';
import type { Provider } from './provider.ts';
export function assertProviderScope(scope:string,p?:Provider){
  if(scope!==GLOBAL&&p?.remote&&!p.allowPrivate)throw new Error('Remote inference for private scopes requires CIC_ALLOW_PRIVATE_REMOTE=yes');
}
