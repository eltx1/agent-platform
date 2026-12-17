// Direct acceptance test. The server inherits no credentials, production paths
// or provider settings. Its external worker is deliberately never launched.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {tenantRouting} from '../lib/tenant-routing.mjs';

const host='127.0.0.1',origin='https://tenant-enrollment.test';
const secret=()=>randomBytes(32).toString('hex');
const legacy={AGENT_BROKER_KEY:secret(),AGENT_BROKER_URL:'http://127.0.0.1:1/run'};

async function check(root){
  const path=join(root,'fixture.sqlite');
  const live={LORD_PRIVATE_BROWSER:'1',LORD_TENANT_LIVE:'1',LORD_TENANT_OWNERS:'*',
    LORD_TENANT_KEY:secret(),LORD_NOVNC_ROOT:root};
  async function withServer(settings,run){
    const reservation=createServer().listen(0,host);
    await once(reservation,'listening');
    const port=reservation.address().port;
    reservation.close();
    await once(reservation,'close');
    const child=spawn(process.execPath,[fileURLToPath(new URL('../server.mjs',import.meta.url))],{
      cwd:root,env:{HOME:root,HOST:host,PORT:String(port),APP_ORIGIN:origin,AGENT_WORKER_MODE:'external',
        DB_PATH:path,...legacy,...settings},stdio:['ignore','ignore','inherit']
    });
    const exited=once(child,'exit');
    const request=(route,cookie,body)=>fetch('http://'+host+':'+port+route,{
      method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},
      body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(3000)
    });
    async function register(handle){
      const res=await request('/api/register',null,{handle,password:secret()});
      assert.equal(res.status,200);
      await res.json();
      // Node fetch has no cookie jar. Return this dummy session only to this loopback test server.
      const header=res.headers.get('set-cookie')||'';
      assert.ok(/^workspace=[0-9a-f]{64};/.test(header)&&header.includes('HttpOnly')&&header.includes('Secure'));
      return header.split(';')[0];
    }
    async function state(cookie){
      const res=await request('/api/state',cookie);
      assert.equal(res.status,200);
      return res.json();
    }
    try{
      for(let i=0;i<120;i++){
        assert.equal(child.exitCode,null,'Web fixture exited before serving requests');
        const status=await request('/health').then(r=>r.json(),()=>null);
        if(status?.status==='ok')return await run({register,state,request});
        await delay(75);
      }
      throw Error('Temporary web server did not start');
    }finally{
      if(child.exitCode===null)child.kill('SIGTERM');
      await exited;
    }
  }
  const before=await withServer({},async({register,state})=>{
    const cookie=await register('before.rollout');
    const initial=await state(cookie);
    assert.equal(initial.agentReady,true);
    assert.equal(initial.privateBrowser,false);
    return cookie;
  });
  const db=new DatabaseSync(path,{timeout:5000});
  try{
    // An older worker may have opened its own connection before the migration.
    const old=tenantRouting(db,legacy);
    const first=db.prepare('SELECT id FROM users').get().id;
    assert.equal(old.route(first).isolated,false);
    const checkEnrollment=n=>{
      assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n,n);
      for(const {id} of db.prepare('SELECT id FROM users').all())assert.equal(old.route(id),null);
    };
    function direct(handle){
      const token=secret(),id=randomUUID();
      db.prepare("INSERT INTO users VALUES(?,?,'','')").run(id,handle);
      assert.equal(old.route(id),null);
      db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(createHash('sha256').update(token).digest('hex'),id,Date.now()+60000);
      return 'workspace='+token;
    }
    const accounts=[[before,'before.rollout']];
    await withServer(live,async({register,state,request})=>{
      checkEnrollment(1);
      accounts.push([await register('after.rollout'),'after.rollout'],[direct('provider.user'),'provider.user']);
      checkEnrollment(3);
      const guest=await state();
      assert.equal(guest.privateBrowser,false);
      assert.equal(guest.privateBrowserLive,false);
      assert.equal(guest.browserBinding,null);
      const bindings=new Set();
      for(const [cookie,handle] of accounts){
        const s=await state(cookie);
        assert.equal(s.user.handle,handle);
        assert.equal(s.privateBrowser,true);
        assert.equal(s.privateBrowserLive,true);
        assert.equal(s.agentReady,true);
        assert.ok(/^[0-9a-f]{64}$/.test(s.browserBinding));
        bindings.add(s.browserBinding);
        const result=await request('/api/work',cookie,{mode:'agent',title:'Isolated fixture',run:true,requestId:randomUUID()});
        assert.equal(result.status,201);
        const {id}=await result.json();
        const job=db.prepare('SELECT j.state,u.handle FROM agent_jobs j JOIN users u ON u.id=j.owner WHERE j.id=?').get(id);
        assert.equal(job.state,'queued');
        assert.equal(job.handle,handle);
        const cancel=await request('/api/agent/cancel',cookie,{id});
        assert.equal((await cancel.json()).state,'cancelled');
      }
      assert.equal(bindings.size,accounts.length);
    });
    await withServer({},async({register,state,request})=>{
      accounts.push([await register('during.rollback'),'during.rollback'],[direct('provider.rollback'),'provider.rollback']);
      checkEnrollment(5);
      for(const [cookie,handle] of accounts){
        const s=await state(cookie);
        assert.equal(s.user.handle,handle);
        assert.equal(s.privateBrowser,false);
        assert.equal(s.privateBrowserLive,false);
        assert.equal(s.browserBinding,null);
        assert.equal(s.agentReady,false);
        const rejected=await request('/api/work',cookie,{mode:'agent',title:'Never share',run:true,requestId:randomUUID()});
        assert.equal(rejected.status,503);
        assert.equal((await rejected.json()).error,'offline');
      }
      assert.equal(db.prepare('SELECT COUNT(*) n FROM usage_agent').get().n,0);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM agent_jobs WHERE state!='cancelled'").get().n,0);
    });
    await withServer(live,async({state})=>{
      checkEnrollment(5);
      for(const [cookie] of accounts)assert.equal((await state(cookie)).privateBrowserLive,true);
    });
    console.log('PASS all-user enrollment, independent browser bindings, task ownership, rollback protection and recovery');
  }finally{db.close()}
}

if(!process.env.NODE_TEST_CONTEXT){
  const root=mkdtempSync(join(tmpdir(),'lord-enrollment-'));
  try{await check(root)}finally{rmSync(root,{recursive:true,force:true})}
}
