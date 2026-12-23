// Run explicitly with node --input-type=module - inside OmniRoute.
// Copy the private snapshot to the host before applying. Never log credentials.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {readFileSync,writeFileSync} from 'node:fs';
const requireState=x=>{if(!x)throw Error('unexpected state')};
const fingerprint=o=>createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0,24);

async function admin(password,send){
  requireState(password);
  const origin='http://127.0.0.1:20128';
  const headers={'Content-Type':'application/json',Origin:origin};
  async function call(path,method='GET',body){
    const r=await send(origin+'/api/'+path,{method,headers:{...headers},redirect:'error',
      signal:AbortSignal.timeout(30000),body:body&&JSON.stringify(body)});
    if(!r.ok){await r.body?.cancel();throw Error(method+' '+r.status)}
    return r;
  }
  const result=await call('auth/login','POST',{password});
  const cookie=result.headers.getSetCookie().find(v=>v.startsWith('auth_token='))?.split(';')[0];
  await result.body?.cancel();
  requireState(cookie&&cookie.length>11);
  headers.Cookie=cookie;
  return async(...a)=>(await call(...a)).json();
}


export const allow={ultra:'nvidia/nvidia/nemotron-3-ultra-550b-a55b',qwen:'nvidia/qwen/qwen4-35b-a3b'};
export function quality(c,selection){
  requireState(c.name==='agent'&&c.strategy==='priority'&&!c.autoConfig);
  const models=structuredClone(c.models);
  requireState(models.length===4&&models.every(m=>m.kind==='model')&&!c.config?.compositeTiers?.enabled);
  for(const name of selection){
    const model=allow[name],id='agent-nim-'+name;
    requireState(Object.hasOwn(allow,name)&&!models.some(m=>m.id===id||m.model===model));
    models.splice(name==='ultra'?1:models.length-1,0,{kind:'model',model,id,weight:0,providerId:'nvidia'});
  }
  return {...c,strategy:'auto',models,config:{...c.config,auto:{routerStrategy:'rules',modePack:'quality-first'}}};
}
const project=({id,name,models,strategy,config})=>({id,name,models,strategy,config:config??{}});
const file='/tmp/lord-agent-priority-dec23.json';
async function main(){
  const [op,rev,...selection]=process.argv.slice(2);
  requireState(op==='status'||selection.length>0);
  const api=await admin(process.env.INITIAL_PASSWORD,fetch);
  const read=async()=>{
    const {combos}=await api('combos');
    return ['agent','chat'].map(name=>{
      const matches=combos.filter(c=>c.name===name);
      requireState(matches.length===1&&!matches[0].autoConfig&&/^[\w-]+$/.test(matches[0].id));
      return project(matches[0]);
    });
  };
  const now=await read(), [c,a]=now;
  const show=([x,y])=>console.log(fingerprint([x,y]),x.strategy,x.models.length,x.models.slice(0,6).map(m=>m.model),Object.keys(x.config),x.config.auto?.modePack,y.strategy,y.models.length);
  if(op==='status'){show(now);return}
  if(op==='save'){
    show(now);
    const next=quality(c,selection);
    show([next,a]);
    writeFileSync(file,JSON.stringify(now),{mode:0o600,flag:'wx'});
    requireState(equal(JSON.parse(readFileSync(file)),now));
    console.log('snapshot verified');return;
  }
  const before=JSON.parse(readFileSync(file));
  const after=[quality(before[0],selection),before[1]];
  requireState(['apply','restore'].includes(op)&&rev===fingerprint(now));
  const [source,dest]=op==='apply'?[before,after]:[after,before];
  requireState(equal(now,source)&&equal(await read(),source));
  const put=({strategy,models,config})=>api('combos/'+c.id,'PUT',{strategy,models,config});
  await put(dest[0]);
  const saved=await read();show(saved);
  requireState(equal(saved,dest));
  console.log('verified agent and unchanged chat');
}
if(process.argv[1]==='-')main().catch(e=>{console.error(/^(PUT|GET|POST) [0-9]{3}$/.test(e.message)?e.message:'not verified '+(e.code||''));process.exitCode=1});
