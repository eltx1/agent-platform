import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {parseEnv} from 'node:util';
import {plan} from '../infra/tenant/host/plan.mjs';
const config={APP_ORIGIN:'https://lordai.net',AGENT_WORKER_MODE:'external',AGENT_BROKER_KEY:'old',
 AGENT_BROKER_URL:'http://127.0.0.1:24190/run',CHAT_GATEWAY_URL:'http://127.0.0.1:24128/v1/chat/completions',
 CHAT_GATEWAY_KEY:'model-secret-fixture',CHAT_MODEL:'model-test'};
test('staging selects a single exact handle, keeps service credentials separate and refuses active jobs',t=>{
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec('CREATE TABLE users(id TEXT,handle TEXT);CREATE TABLE agent_jobs(state TEXT)');
 const a=randomUUID(),b=randomUUID();
 db.prepare('INSERT INTO users VALUES(?,?),(?,?)').run(a,'alice',b,'bob');
 for(const bad of ['*','ALICE','other','bob,alice'])assert.throws(()=>plan(db,config,bad,2222));
 assert.throws(()=>plan(db,{...config,LORD_TENANT_OWNERS:'*'},'alice',2222));
 const files=plan(db,config,'alice',2222);
 const app=parseEnv(files['app.env']),broker=parseEnv(files['broker.env']);
 assert.equal(app.LORD_TENANT_OWNERS,a);
 assert.equal(broker.LORD_TENANT_OWNERS,a);
 assert.equal(app.LORD_TENANT_KEY,broker.LORD_TENANT_KEY);
 assert.notEqual(app.LORD_TENANT_KEY,config.AGENT_BROKER_KEY);
 assert.ok(!app.CHAT_GATEWAY_KEY&&!broker.CHAT_GATEWAY_KEY&&!app.DOCKER_HOST);
 assert.equal(parseEnv(files['model.env']).CHAT_GATEWAY_KEY,config.CHAT_GATEWAY_KEY);
 assert.ok(!files['model.env'].includes(app.LORD_TENANT_KEY));
 db.exec("INSERT INTO agent_jobs VALUES('running')");
 assert.throws(()=>plan(db,config,'alice',2222),/Drain/);
});
