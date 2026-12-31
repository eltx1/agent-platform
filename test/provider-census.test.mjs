import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {providerCensus} from '../lib/model-evals.mjs';
import {readLab} from '../lib/evaluation-link.mjs';
test('operators can distinguish absent, disabled and connected providers outside pools without exporting accounts',()=>{
 const db=new DatabaseSync(':memory:');
 assert.equal(providerCensus(db),undefined);
 db.exec(`CREATE TABLE provider_connections(provider,is_active,api_key,provider_specific_data);
 CREATE TABLE provider_nodes(id,prefix,base_url);
 INSERT INTO provider_nodes VALUES('node1','internal','https://api.cloudflare.com/client/v4/accounts/private/ai/v1');
 INSERT INTO provider_connections VALUES ('node1',1,'secret',NULL),('cloudflare',0,'secret','bad-json'),('newvendor',1,'secret',NULL);`);
 const providers=providerCensus(db);
 assert.deepEqual(providers,[{name:'cloudflare',active:1,total:2},{name:'newvendor',active:1,total:1}]);
 const lab=readLab({version:1,candidates:[],total:0,remaining:0,token:'a'.repeat(64),providers:[...providers,{name:'private@x',active:3,total:1}]},Date.now());
 assert.deepEqual(lab.providers,providers);
 db.close();
});
