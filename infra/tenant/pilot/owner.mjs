import {readFileSync} from 'node:fs';
import {join} from 'node:path';

// The initial host pilot has exactly one owner. A broad web flag, a handle,
// or a demo transport must never expose a synthetic run to a real account.
export function pilotOwner(dir,id){
  if(!dir)return ()=>true;
  if(typeof id!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id))
    throw Error('The internal pilot requires one owner UUID');
  if(readFileSync(join(dir,'mode'),'utf8')!=='socket')throw Error('A reviewed model bridge is required');
  return owner=>owner===id;
}
