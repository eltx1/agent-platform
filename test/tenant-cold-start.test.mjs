import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {configFor,networkManager} from '../infra/tenant/live/network.mjs';
import {coldTiming,recentBoots} from '../infra/tenant/docker.mjs';
import {withMemoryReservations} from '../infra/tenant/guards.mjs';
import {pool} from '../infra/tenant/pool.mjs';

const token='3'.repeat(64);
test('new gateway configs use current ownership and exact tool-plugin policy in every scope',()=>{
  const scoped=configFor(token,['www.iana.org']);
  assert.deepEqual(scoped.plugins.allow,['browser','memory-core']);
  const fetch=configFor(token,[],null,'fetch');
  assert.deepEqual(fetch.plugins.allow,['memory-core']);
  assert.deepEqual(fetch.tools.allow,['web_fetch']);
  const search=configFor(token,[],null,true);
  assert.deepEqual(search.plugins.allow,['lord-search']);
  const chat=configFor(token,[],null,false,true);
  const paid=configFor(token,[],null,'x',false,false,'xai-'+token);
  const dialog=configFor(token,[],null,false,false,true);
  const repo=configFor(token,[],{job:'a'.repeat(36),attempt:1});
  for(const cfg of [scoped,dialog,fetch,repo,search,chat,paid]){
    assert.deepEqual(cfg.meta.migrations,{skillWorkshopPlugin:true,modelPolicyAllowlist:true,skillLibraryToolSplit:true});
    for(const agent of Object.values(cfg.agents.entries))assert.ok(!Object.hasOwn(agent,'default'));
    if(cfg===chat||cfg===paid){
      assert.deepEqual(Object.keys(cfg.agents.entries),[cfg===paid?'research':'platform']);
      assert.equal(cfg.agents.defaults.authInheritance,undefined);
    }else{
      assert.equal(cfg.agents.ownership,'explicit');
      assert.equal(cfg.agents.defaults.systemAgent.agentId,'platform');
      assert.equal(cfg.agents.defaults.authInheritance.agentId,'platform');
      assert.equal(cfg.talk.agentId,'platform');
    }
  }
});

test('changed grants fully retire the old gateway and report only bounded stage names and times',async()=>{
  let clock=0;
  const now=()=>clock;
  const events=[];
  const guarded=withMemoryReservations({
    paused:()=>false,
    stop:async()=>{events.push('retire');clock+=20},
    async start(k,mode,hosts,signal,prior){
      events.push('start');
      const t=coldTiming({...prior,owner:k,hosts},now);
      await t.phase('gateway_ms',async()=>{clock+=45});
      t.report(true);
      return 1;
    }
  },{readFileSync(){return 'MemTotal: 11000000 kB\nMemAvailable: 10000000 kB\n'}});
  const p=pool(guarded,{max:1,idle:1000,now});
  await p.run('owner',async()=>{},[]);
  assert.deepEqual(recentBoots().at(-1),{ready:true,total_ms:45,admission_ms:0,launch_ms:45,gateway_ms:45});
  await p.run('owner',async()=>{},['www.iana.org']);
  await p.run('owner',async()=>{},['www.iana.org']);
  assert.deepEqual(events,['start','retire','start']);
  assert.deepEqual(recentBoots().at(-1),{ready:true,total_ms:65,admission_ms:0,launch_ms:45,
    gateway_ms:45,scope_change_ms:20,retire_ms:20});
  clock+=1100;
  await p.run('owner',async()=>{},['www.iana.org']);
  assert.equal(recentBoots().at(-1).retire_ms,20);
  assert.equal(recentBoots().at(-1).scope_change_ms,undefined);
  await p.run('second',async()=>{},[]);
  assert.deepEqual(recentBoots().at(-1),{ready:true,total_ms:65,admission_ms:20,launch_ms:45,gateway_ms:45});
});

test('old link teardown overlaps read-only label checks, then deletes peer before bridge',async t=>{
  const root=mkdtempSync(join(tmpdir(),'lord-links-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  mkdirSync(join(root,'bridge'),{mode:0o700});
  mkdirSync(join(root,'state'),{mode:0o700});
  const waiting=Promise.withResolvers(),events=[];
  const network=networkManager(async args=>{
    events.push(args.slice(0,2).join(' '));
    if(args[1]==='ls'){
      assert.ok(args.includes('label=net.lordai.link='+token));
      if(args[0]==='container')await waiting.promise;
      return (args[0]==='container'?'lord-netpeer-':'lord-net-')+token;
    }
  },join(root,'state'),'fixture');
  const stopped=network.stop(token);
  assert.deepEqual(events,['container ls','network ls']);
  waiting.resolve();
  await stopped;
  assert.deepEqual(events,['container ls','network ls','rm -f','network rm']);
});
