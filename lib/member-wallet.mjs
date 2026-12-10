import {randomUUID} from 'node:crypto';

const MAX_MINOR=Number.MAX_SAFE_INTEGER;
const POOL_MONTH=/^[0-9]{4}-(0[1-9]|1[0-2])$/;

function fail(status,code){
  throw Object.assign(new Error(code),{status,code});
}

function validatePeriod(period){
  if(typeof period!=='string'||!POOL_MONTH.test(period))fail(400,'invalid');
}

const MAX_BNB_UNITS=(1n<<256n)-1n;
const BASE_UNITS=10n**18n;

// Accept decimal strings only. JSON numbers cannot represent 18-digit fractions.
export function parseBnbUnits(amount){
  if(typeof amount!=='string'||amount.length>79||!/^(0|[1-9][0-9]*)(\.[0-9]{1,18})?$/.test(amount))fail(400,'invalid_bnb_amount');
  const [whole,decimal='']=amount.split('.');
  const units=BigInt(whole)*BASE_UNITS+BigInt(decimal.padEnd(18,'0'));
  if(units>MAX_BNB_UNITS)fail(400,'invalid_bnb_amount');
  return units;
}

export function formatBnbUnits(units){
  if(typeof units==='string' && units.length<=78 && /^(0|[1-9][0-9]*)$/.test(units))units=BigInt(units);
  if(typeof units!=='bigint'||units<0n||units>MAX_BNB_UNITS)fail(400,'invalid_bnb_amount');
  const whole=(units/BASE_UNITS).toString();
  const fraction=(units%BASE_UNITS).toString().padStart(18,'0').replace(/0+$/,'');
  return fraction?whole+'.'+fraction:whole;
}

export function bnbAsset(chainId){
  if(chainId!==56&&chainId!==97)fail(400,'unsupported_network');
  const networkId='eip155:'+chainId;
  return {chainId,networkId,assetId:networkId+'/native',symbol:chainId===56?'BNB':'tBNB',decimals:18};
}

// Lowercase input only until an audited EIP-55 checksum validator is integrated.
// Never lowercase a mixed-case address automatically and discard its checksum.
export function bnbAccount(chainId,address){
  const {networkId}=bnbAsset(chainId);
  if(typeof address!=='string'||!/^0x[0-9a-f]{40}$/.test(address))fail(400,'invalid_bnb_address');
  return {chainId,address,accountId:networkId+':'+address};
}

export function describeBnbTransfer({chainId,recipient,amount}){
  const asset=bnbAsset(chainId);
  const account=bnbAccount(chainId,recipient);
  const units=parseBnbUnits(amount);
  if(units===0n||recipient==='0x'+'0'.repeat(40))fail(400,'invalid_bnb_transfer');
  return {asset,recipient:account,amount:formatBnbUnits(units),amountBaseUnits:units.toString()};
}

export function memberWallet(db){
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS member_wallets(
      id TEXT PRIMARY KEY NOT NULL,
      user TEXT NOT NULL UNIQUE REFERENCES users(id),
      created INTEGER NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS member_wallet_on_registration AFTER INSERT ON users BEGIN
      INSERT INTO member_wallets(id,user,created)
      VALUES('mw_'||lower(hex(randomblob(16))),NEW.id,unixepoch()*1000);
    END;
    INSERT INTO member_wallets(id,user,created)
      SELECT 'mw_'||lower(hex(randomblob(16))),u.id,unixepoch()*1000 FROM users u
      WHERE NOT EXISTS(SELECT 1 FROM member_wallets w WHERE w.user=u.id);

    CREATE TABLE IF NOT EXISTS wallet_networks(
      chain_id INTEGER PRIMARY KEY,
      network TEXT NOT NULL,
      environment TEXT NOT NULL CHECK(environment IN ('mainnet','testnet')),
      native_symbol TEXT NOT NULL,
      native_decimals INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO wallet_networks VALUES
      (56,'BNB Smart Chain','mainnet','BNB',18),
      (97,'BNB Smart Chain','testnet','tBNB',18);

    -- One immutable journal row encodes both sides of a USD transfer. The view
    -- expands it into balanced postings, so a partial posting cannot commit.
    CREATE TABLE IF NOT EXISTS creator_usd_journal(
      id TEXT PRIMARY KEY NOT NULL,
      event_id TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL CHECK(kind IN('fund','release','earn')),
      period TEXT NOT NULL,
      wallet TEXT REFERENCES member_wallets(id),
      amount_minor INTEGER NOT NULL CHECK(typeof(amount_minor)='integer' AND amount_minor BETWEEN 1 AND 9007199254740991),
      created INTEGER NOT NULL,
      CHECK ((kind='earn')=(wallet IS NOT NULL))
    );
    CREATE INDEX IF NOT EXISTS creator_journal_wallet ON creator_usd_journal(wallet,created DESC);
    CREATE INDEX IF NOT EXISTS creator_journal_month ON creator_usd_journal(period);
    CREATE TRIGGER IF NOT EXISTS creator_journal_no_update BEFORE UPDATE ON creator_usd_journal BEGIN
      SELECT RAISE(ABORT,'Immutable journal');
    END;
    CREATE TRIGGER IF NOT EXISTS creator_journal_no_delete BEFORE DELETE ON creator_usd_journal BEGIN
      SELECT RAISE(ABORT,'Immutable journal');
    END;
    CREATE VIEW IF NOT EXISTS creator_usd_postings AS
      SELECT id,period,'USD' currency,
        CASE kind WHEN 'fund' THEN 'expense:creator-rewards' ELSE 'pool:'||period END account,
        amount_minor debit_minor,0 credit_minor FROM creator_usd_journal
      UNION ALL
      SELECT id,period,'USD' currency,
        CASE kind WHEN 'fund' THEN 'pool:'||period WHEN 'release' THEN 'expense:creator-rewards' ELSE wallet END account,
        0 debit_minor,amount_minor credit_minor FROM creator_usd_journal;
    COMMIT;
  `);

  const findMember=db.prepare('SELECT id,created FROM member_wallets WHERE user=?');
  const findEvent=db.prepare('SELECT id,kind,period,wallet,amount_minor FROM creator_usd_journal WHERE event_id=?');
  const balance=db.prepare('SELECT coalesce(sum(amount_minor),0) minor FROM creator_usd_journal WHERE wallet=?');
  const monthBalance=db.prepare(`SELECT coalesce(sum(CASE kind WHEN 'fund' THEN amount_minor ELSE -amount_minor END),0) minor
    FROM creator_usd_journal WHERE period=?`);
  const add=db.prepare('INSERT INTO creator_usd_journal(id,event_id,kind,period,wallet,amount_minor,created) VALUES(?,?,?,?,?,?,?)');
  const history=db.prepare(`SELECT id,period,amount_minor amountMinor,created FROM creator_usd_journal
    WHERE wallet=? ORDER BY created DESC,rowid DESC LIMIT 40`);
  const networkList=db.prepare(`SELECT chain_id chainId,network name,environment,native_symbol symbol,
    native_decimals decimals FROM wallet_networks WHERE chain_id IN(56,97) ORDER BY chain_id`);

  function poolBalance(period){
    validatePeriod(period);
    return monthBalance.get(period).minor;
  }
  function record(kind,{period,userId,amountMinor,eventId}){
    validatePeriod(period);
    if(typeof eventId!=='string'||!eventId.trim()||eventId.length>180||
       !Number.isSafeInteger(amountMinor)||amountMinor<=0)fail(400,'invalid');
    if(kind==='earn' && (typeof userId!=='string'||!userId))fail(400,'invalid');

    // Share the caller's settlement transaction, or acquire the write lock here
    // before reading the remaining period budget.
    const nested=db.isTransaction;
    db.exec(nested?'SAVEPOINT member_wallet_post':'BEGIN IMMEDIATE');
    try{
      let wallet=null;
      if(kind==='earn'){
        const member=findMember.get(userId);
        if(!member)fail(404,'not_found');
        wallet=member.id;
      }
      const prior=findEvent.get(eventId);
      if(prior && (prior.kind!==kind||prior.period!==period||prior.wallet!==wallet||prior.amount_minor!==amountMinor))fail(409,'event_conflict');
      let id=prior?.id;
      if(!prior){
        const available=poolBalance(period);
        if(kind!=='fund' && amountMinor>available)fail(409,'insufficient_pool');
        if(kind==='fund' && amountMinor>MAX_MINOR-available)fail(409,'amount_limit');
        if(kind==='earn' && amountMinor>MAX_MINOR-balance.get(wallet).minor)fail(409,'amount_limit');
        id=randomUUID();
        add.run(id,eventId,kind,period,wallet,amountMinor,Date.now());
      }
      db.exec(nested?'RELEASE member_wallet_post':'COMMIT');
      return {id,applied:!prior};
    }catch(error){
      db.exec(nested?'ROLLBACK TO member_wallet_post; RELEASE member_wallet_post':'ROLLBACK');
      throw error;
    }
  }
  function get(user){
    if(!user?.id)fail(401,'login');
    const member=findMember.get(user.id);
    if(!member)fail(404,'not_found');
    return {
      id:member.id,created:member.created,
      earnings:{currency:'USD',decimals:2,amountMinor:balance.get(member.id).minor,history:history.all(member.id)},
      networks:networkList.all().map(n=>({...n,...bnbAsset(n.chainId),status:'planned',depositAddress:null}))
    };
  }
  return {
    get,poolBalance,
    fundCreatorPool:data=>record('fund',data),
    releaseCreatorPool:data=>record('release',data),
    creditCreator:data=>record('earn',data)
  };
}
