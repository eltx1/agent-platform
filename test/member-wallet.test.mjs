import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {memberWallet,bnbAsset,bnbAccount,parseBnbUnits,formatBnbUnits,describeBnbTransfer} from '../lib/member-wallet.mjs';

function database(path=':memory:'){
  const db=new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY); INSERT OR IGNORE INTO users VALUES('alice'),('bob')");
  return db;
}
const period='2026-12';
const fund={period,eventId:'budget',amountMinor:1300};
const earn={period,eventId:'payout-a',userId:'alice',amountMinor:1100};
const fails=(fn,code)=>assert.throws(fn,error=>error.code===code);

test('accounts survive reopening, backfill once, and provision new members on registration',t=>{
  const dir=mkdtempSync(join(tmpdir(),'member-wallet-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'wallet.db');
  let db=database(path),wallet=memberWallet(db);
  const alice=wallet.get({id:'alice'});
  assert.match(alice.id,/^mw_[0-9a-f]{32}$/);
  assert.notEqual(alice.id,wallet.get({id:'bob'}).id);
  assert.equal(alice.earnings.amountMinor,0);
  assert.deepEqual(alice.networks.map(n=>[n.chainId,n.symbol,n.decimals,n.status,n.depositAddress]),
    [[56,'BNB',18,'planned',null],[97,'tBNB',18,'planned',null]]);
  fails(()=>wallet.get(null),'login');fails(()=>wallet.get({id:'missing'}),'not_found');
  db.exec("INSERT INTO users VALUES('newbie')");
  const newbie=wallet.get({id:'newbie'}).id;
  wallet.fundCreatorPool(fund);wallet.creditCreator(earn);
  db.close();db=database(path);t.after(()=>db.close());wallet=memberWallet(db);
  assert.equal(wallet.get({id:'alice'}).id,alice.id);
  assert.equal(wallet.get({id:'newbie'}).id,newbie);
  assert.equal(wallet.get({id:'alice'}).earnings.amountMinor,1100);
  assert.equal(db.prepare('SELECT count(*) n FROM member_wallets').get().n,3);
});

test('budget entries balance, replay safely, and expose only own creator credits',t=>{
  const db=database();t.after(()=>db.close());const wallet=memberWallet(db);
  const first=wallet.fundCreatorPool(fund);assert.equal(first.applied,true);
  assert.deepEqual(wallet.fundCreatorPool(fund),{id:first.id,applied:false});
  const credit=wallet.creditCreator(earn);
  assert.deepEqual(wallet.creditCreator(earn),{id:credit.id,applied:false});
  for(const changed of [{userId:'bob'},{amountMinor:1000},{period:'2027-01'}])
    fails(()=>wallet.creditCreator({...earn,...changed}),'event_conflict');
  fails(()=>wallet.releaseCreatorPool(earn),'event_conflict');
  fails(()=>wallet.creditCreator({...earn,eventId:'twice'}),'insufficient_pool');
  fails(()=>wallet.creditCreator({...earn,userId:'missing',eventId:'x'}),'not_found');
  assert.equal(wallet.poolBalance(period),200);
  const release={period,eventId:'remainder',amountMinor:200};
  wallet.releaseCreatorPool(release);assert.equal(wallet.releaseCreatorPool(release).applied,false);
  assert.equal(wallet.poolBalance(period),0);
  const journal=db.prepare('SELECT id,count(*) n,sum(debit_minor) debit,sum(credit_minor) credit FROM creator_usd_postings GROUP BY id').all();
  assert.equal(journal.length,3);
  for(const row of journal){assert.equal(row.n,2);assert.equal(row.credit,row.debit);}
  assert.deepEqual(wallet.get({id:'alice'}).earnings.history.map(e=>e.id),[credit.id]);
  assert.deepEqual(wallet.get({id:'bob'}).earnings.history,[]);
  assert.throws(()=>db.exec('DELETE FROM creator_usd_journal'),/Immutable/);
  assert.throws(()=>db.exec('UPDATE creator_usd_journal SET amount_minor=1'),/Immutable/);
});

test('external settlement is atomic and rejected inputs do not poison caller transactions',t=>{
  const db=database();t.after(()=>db.close());const wallet=memberWallet(db);
  db.exec('BEGIN IMMEDIATE');
  wallet.fundCreatorPool(fund);wallet.creditCreator(earn);
  fails(()=>wallet.creditCreator({...earn,eventId:'overflow'}),'insufficient_pool');
  assert.equal(db.isTransaction,true);
  db.exec('ROLLBACK');
  assert.equal(wallet.poolBalance(period),0);
  assert.equal(wallet.get({id:'alice'}).earnings.amountMinor,0);
  assert.equal(wallet.fundCreatorPool(fund).applied,true);
  db.exec('BEGIN IMMEDIATE');
  assert.equal(wallet.creditCreator(earn).applied,true);db.exec('COMMIT');
  assert.equal(wallet.creditCreator(earn).applied,false);
});

test('enforces exact, positive USD minor units and limits each budget and wallet',t=>{
  const db=database();t.after(()=>db.close());const wallet=memberWallet(db);
  for(const amountMinor of [0,-1,0.5,NaN,Infinity,'100',Number.MAX_SAFE_INTEGER+1])
    fails(()=>wallet.fundCreatorPool({...fund,amountMinor}),'invalid');
  for(const badPeriod of ['','2026-13','2026-2',null])fails(()=>wallet.poolBalance(badPeriod),'invalid');
  wallet.fundCreatorPool({...fund,amountMinor:Number.MAX_SAFE_INTEGER});
  fails(()=>wallet.fundCreatorPool({...fund,eventId:'second',amountMinor:1}),'amount_limit');
  wallet.creditCreator({...earn,amountMinor:Number.MAX_SAFE_INTEGER});
  wallet.fundCreatorPool({...fund,eventId:'extra',amountMinor:1});
  fails(()=>wallet.creditCreator({...earn,eventId:'too-much',amountMinor:1}),'amount_limit');
  assert.equal(wallet.poolBalance(period),1);
  assert.equal(wallet.get({id:'alice'}).earnings.amountMinor,Number.MAX_SAFE_INTEGER);
});

test('BNB native units round-trip uint256 boundaries without floating-point conversion',()=>{
  const max=(1n<<256n)-1n;
  for(const [text,units] of [['0',0n],['0.000000000000000001',1n],['1.120000000000000000',1120000000000000000n],
    ['9007199254740993.010000000000000001',9007199254740993010000000000000001n]]){
    assert.equal(parseBnbUnits(text),units);
    assert.equal(parseBnbUnits(formatBnbUnits(units)),units);
    assert.equal(formatBnbUnits(units.toString()),formatBnbUnits(units));
  }
  assert.equal(parseBnbUnits(formatBnbUnits(max)),max);
  for(const bad of [1,NaN,null,'',' 1','1 ','+1','-1','1e18','01','1.','0.0000000000000000001','9'.repeat(79)])
    fails(()=>parseBnbUnits(bad),'invalid_bnb_amount');
  for(const bad of [1,-1n,max+1n,'00','-1','0.1','1e2',null])
    fails(()=>formatBnbUnits(bad),'invalid_bnb_amount');
});

test('transfer descriptions bind a canonical account to its specific chain and serialize exact amounts',()=>{
  const recipient='0x'+'1a'.repeat(20),amount='1.000000000000000001';
  const description=describeBnbTransfer({chainId:56,recipient,amount});
  const testnet=describeBnbTransfer({chainId:97,recipient,amount});
  assert.equal(description.amountBaseUnits,'1000000000000000001');
  assert.equal(description.recipient.accountId,'eip155:56:'+recipient);
  assert.equal(description.asset.symbol,'BNB');assert.equal(testnet.asset.symbol,'tBNB');
  assert.notEqual(testnet.asset.assetId,description.asset.assetId);
  assert.notEqual(testnet.recipient.accountId,description.recipient.accountId);
  assert.deepEqual(JSON.parse(JSON.stringify(description)),description);
  for(const chain of [1,204,'56',null])fails(()=>bnbAsset(chain),'unsupported_network');
  for(const invalid of [recipient.slice(1),recipient+'0',recipient.replace('1a','1A'),recipient.replace('a','z'),null])
    fails(()=>bnbAccount(56,invalid),'invalid_bnb_address');
  fails(()=>describeBnbTransfer({chainId:56,recipient:'0x'+'0'.repeat(40),amount}),'invalid_bnb_transfer');
  fails(()=>describeBnbTransfer({chainId:56,recipient,amount:'0'}),'invalid_bnb_transfer');
});
