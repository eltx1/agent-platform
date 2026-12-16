// Eligibility comes from immutable database IDs. Reverting configuration must
// never silently redirect a previously isolated workspace to a shared gateway.
export function tenantRouting(db,env=process.env){
  const enabled=env.LORD_PRIVATE_BROWSER==='1';
  const selection=(env.LORD_TENANT_OWNERS||'').trim();
  const ids=new Set(selection.split(',').map(id=>id.trim()));
  const secret=env.LORD_TENANT_KEY;
  const shared=env.AGENT_BROKER_KEY&&env.AGENT_BROKER_URL?
    {url:env.AGENT_BROKER_URL,key:env.AGENT_BROKER_KEY,isolated:false}:null;
  if(enabled){
    if(!secret||secret.length<32||secret===env.AGENT_BROKER_KEY)throw Error('A distinct tenant credential is required');
    if(selection!=='*'&&[...ids].some(id=>!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)))
      throw Error('Select immutable workspace UUIDs or explicitly select all accounts');
  }
  const dedicated=enabled?{url:'http://127.0.0.1:24191/run',key:secret,isolated:true}:null;
  db.exec('CREATE TABLE IF NOT EXISTS isolated_owners(owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE)');
  const has=db.prepare('SELECT 1 FROM isolated_owners WHERE owner=?');
  const enroll=db.prepare('INSERT OR IGNORE INTO isolated_owners(owner) SELECT id FROM users WHERE id=?');
  if(enabled){
    if(selection==='*')db.exec('INSERT OR IGNORE INTO isolated_owners(owner) SELECT id FROM users');
    else for(const id of ids)enroll.run(id);
  }
  function allowed(user){return Boolean(enabled&&user?.id&&(selection==='*'||ids.has(user.id)))}
  function remember(id){
    if(allowed({id})&&!has.get(id))enroll.run(id);
  }
  function route(id){
    if(allowed({id}))return dedicated;
    return has.get(id)?null:shared;
  }
  return {enabled,allowed,remember,route,online:Boolean(shared||dedicated)};
}
