// Admin-managed GAM inventory and authorized-seller declarations. A revision
// covers the entire configuration so restoring it cannot mix file versions.
// Syntax checks do not assert publisher ownership, approval or actual delivery.
const platforms=['web','pwa','android','ios'];
const names=['ads.txt','app-ads.txt'];
const retained=20;
const reject=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keys=(value,allowed)=>record(value)&&Object.keys(value).every(k=>allowed.includes(k));
const exact=(value,fields)=>keys(value,fields)&&fields.every(k=>Object.hasOwn(value,k));
const version=n=>Number.isSafeInteger(n)&&n>=0;
const web=surface=>surface==='web'||surface==='pwa';
const defaults=surface=>web(surface)?{enabled:true,feed:'',rail:'',interval:6}:{enabled:true,feed:''};

function inventory(enabled,surfaces){
  if(typeof enabled!=='boolean'||!exact(surfaces,platforms))reject();
  for(const surface of platforms){
    const item=surfaces[surface];
    if(!exact(item,Object.keys(defaults(surface)))||typeof item.enabled!=='boolean')reject();
    if(web(surface)&&(!Number.isInteger(item.interval)||item.interval<3||item.interval>20))reject();
    // Deliberately limit unit codes to the subset accepted by all renderers.
    for(const path of web(surface)?[item.feed,item.rail]:[item.feed]){
      if(path==='')continue;
      // Native debug builds select their test inventory locally.
      if(!web(surface)&&typeof path==='string'&&/^\/21775744923\/example\//i.test(path))reject(400,'invalid_ad_unit');
      if(typeof path!=='string'||path.length>255||!/^\/[1-9]\d{0,19}(?:,[1-9]\d{0,19})?(?:\/[\w.-]{1,100}){1,10}$/.test(path)||
        path.split('/').some(part=>part==='.'||part==='..'))reject(400,'invalid_ad_unit');
    }
  }
  return {enabled,surfaces};
}

function domain(value){
  const labels=value.split('.');
  return value.length<=253&&labels.length>1&&/[a-z]/i.test(labels.at(-1))&&
    labels.every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}
export function sellerFile(text){
  const invalid=()=>reject(400,'invalid_ads_txt');
  if(typeof text!=='string'||!text.isWellFormed()||/[<>\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(text))invalid();
  if(Buffer.byteLength(text)>128*1024)reject(413,'too_large');
  const content=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  let sellers=0;
  const managers=new Map();
  for(const raw of content.split('\n')){
    const line=raw.split('#',1)[0].trim();
    if(!line)continue;
    const variable=/^([a-z][a-z0-9_.-]*)\s*=(.*)$/i.exec(line);
    if(variable){
      const key=variable[1].toUpperCase(),value=variable[2].trim();
      if(!value)invalid();
      if(['SUBDOMAIN','INVENTORYPARTNERDOMAIN','OWNERDOMAIN'].includes(key)&&!domain(value))invalid();
      if(key==='MANAGERDOMAIN'){
        const parts=value.split(',').map(x=>x.trim());
        if(parts.length>2||!domain(parts[0])||parts[1]&&!/^[a-z]{2}$/i.test(parts[1]))invalid();
        const country=parts[1]?.toUpperCase()||'';
        if(managers.has(country)&&managers.get(country)!==parts[0].toLowerCase())invalid();
        managers.set(country,parts[0].toLowerCase());
      }
      // CONTACT and extension variables may contain free text.
      continue;
    }
    // IAB ads.txt 1.1 sections 3.4–3.5. Keep comments, extension fields
    // and line order intact, including declarations from other exchanges.
    const fields=line.split(';',1)[0].split(',').map(x=>x.trim());
    const [exchange,account,relation]=fields;
    if(fields.length<3||fields.length>4||fields.some(field=>!field||/\s/.test(field))||
      !domain(exchange)||!['DIRECT','RESELLER'].includes(relation.toUpperCase()))invalid();
    if(exchange.toLowerCase()==='google.com'&&!/^pub-\d{16}$/.test(account))invalid();
    sellers++;
  }
  // Never turn an accidental blank paste into an authorization change.
  if(!sellers)invalid();
  return content;
}

function seedSnapshot(seed){
  if(!keys(seed,['enabled','surfaces','files'])||
     !keys(seed.surfaces===undefined?{}:seed.surfaces,platforms)||
     !keys(seed.files===undefined?{}:seed.files,names))reject();
  const surfaces={};
  for(const surface of platforms){
    const item=seed.surfaces?.[surface];
    if(item!==undefined&&!record(item))reject();
    surfaces[surface]={...defaults(surface),...item};
  }
  const files={};
  for(const name of names){
    const source=seed.files?.[name];
    files[name]=source==null?null:sellerFile(source);
  }
  return {...inventory(seed.enabled===undefined?true:seed.enabled,surfaces),files};
}

export function adSettings(db,{admin,entitlement,seed={}}){
  db.exec(`CREATE TABLE IF NOT EXISTS ad_revisions(
    version INTEGER PRIMARY KEY CHECK(version>=0),created INTEGER NOT NULL,action TEXT NOT NULL,
    enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),surfaces TEXT NOT NULL,
    web_file TEXT,app_file TEXT
  );
  CREATE TABLE IF NOT EXISTS ad_inventory_import(
    id INTEGER PRIMARY KEY CHECK(id=1),created INTEGER NOT NULL
  )`);
  const insert=db.prepare('INSERT INTO ad_revisions(version,created,action,enabled,surfaces,web_file,app_file) VALUES(?,?,?,?,?,?,?)');
  const latest=db.prepare('SELECT * FROM ad_revisions ORDER BY version DESC LIMIT 1');
  const channel=db.prepare('SELECT enabled,surfaces FROM ad_revisions ORDER BY version DESC LIMIT 1');
  function transaction(fn){
    db.exec('BEGIN IMMEDIATE');
    try{const result=fn();db.exec('COMMIT');return result}
    catch(e){db.exec('ROLLBACK');throw e}
  }
  function store(n,action,{enabled,surfaces,files},created){
    insert.run(n,created,action,Number(enabled),JSON.stringify(surfaces),files['ads.txt'],files['app-ads.txt']);
  }
  // The first rollout may have initialized a blank console before the
  // publisher supplied inventory. Only that exact pristine revision is eligible.
  // Recheck inside the write lock so a concurrent admin save always wins.
  const supplied=record(seed)&&Object.keys(seed).length>0;
  if(!channel.get()||supplied)transaction(()=>{
    const row=latest.get();
    if(!row){
      store(0,'initial',seedSnapshot(seed),Date.now());
      return;
    }
    if(!supplied||row.version!==0||row.action!=='initial'||row.enabled!==1||
       row.web_file!==null||row.app_file!==null||
       row.surfaces!==JSON.stringify(seedSnapshot({}).surfaces))return;
    if(db.prepare('SELECT 1 FROM ad_inventory_import WHERE id=1').get()||
       db.prepare("SELECT 1 FROM audit WHERE action='ads' LIMIT 1").get())return;
    const incoming=seedSnapshot(seed);
    if(!Object.values(incoming.surfaces).some(slot=>slot.feed||slot.rail)&&
       !Object.values(incoming.files).some(Boolean))return;
    // The marker survives retention pruning. Store it, the reversible
    // revision and a non-personal audit record in the same transaction.
    const now=Date.now();
    db.prepare('INSERT INTO ad_inventory_import(id,created) VALUES(1,?)').run(now);
    store(1,'imported',incoming,now);
    db.prepare("INSERT INTO audit(actor,action,target,created) VALUES('system','ads','imported → v1',?)").run(now);
  });
  const requireAdmin=user=>{if(!admin(user))reject(403,'forbidden')};
  function unpack(row){
    return {version:row.version,enabled:Boolean(row.enabled),surfaces:JSON.parse(row.surfaces),
      files:{'ads.txt':row.web_file,'app-ads.txt':row.app_file}};
  }
  function read(user){
    requireAdmin(user);
    const current=unpack(latest.get());
    const history=db.prepare('SELECT version,created,action FROM ad_revisions WHERE version<? ORDER BY version DESC LIMIT ?')
      .all(current.version,retained).map(row=>({...row}));
    return {...current,history};
  }
  function write(user,data){
    requireAdmin(user);
    if(!record(data)||!version(data.version))reject();
    return transaction(()=>{
      const previous=unpack(latest.get());
      if(data.version!==previous.version)reject(409,'stale_ads');
      const next=previous.version+1;
      let change,action;
      if(exact(data,['version','enabled','surfaces'])){
        action='settings';
        change={...inventory(data.enabled,data.surfaces),files:previous.files};
      }else if(exact(data,['version','name','content'])&&names.includes(data.name)){
        action=data.name;
        change={...previous,files:{...previous.files,[action]:sellerFile(data.content)}};
      }else if(exact(data,['version','restore'])&&version(data.restore)){
        action='restore';
        const saved=db.prepare('SELECT * FROM ad_revisions WHERE version=? AND version<?').get(data.restore,previous.version);
        if(!saved)reject(404,'not_found');
        const {enabled,surfaces,files}=unpack(saved);
        // Restore complete, still-valid settings. Never fill missing fields
        // from newer defaults or trust an invalid previously saved record.
        for(const name of names)if(files[name]!==null)sellerFile(files[name]);
        change={...inventory(enabled,surfaces),files};
      }else reject();
      const created=Date.now();
      store(next,action,change,created);
      db.prepare('DELETE FROM ad_revisions WHERE version<?').run(next-retained);
      const target=(action==='restore'?'restore v'+data.restore:action)+' → v'+next;
      db.prepare("INSERT INTO audit(actor,action,target,created) VALUES(?,'ads',?,?)").run(user.id,target,created);
      return read(user);
    });
  }
  function active(surface){
    if(!platforms.includes(surface))return null;
    const policy=channel.get();
    if(policy.enabled!==1)return null;
    const item=JSON.parse(policy.surfaces)[surface];
    return item.enabled===true?item:null;
  }
  function delivery(user,surface){
    const item=active(surface);
    if(!item||user&&entitlement(user.id,Date.now(),false).adfree)return {enabled:false};
    return {enabled:true,feed:item.feed,rail:item.rail??'',interval:item.interval??6};
  }
  function file(name){
    if(!names.includes(name))reject();
    const row=latest.get();
    return name==='ads.txt'?row.web_file:row.app_file;
  }
  return {read,write,delivery,file,enabled:surface=>Boolean(active(surface))};
}
