// Eligibility comes from immutable database IDs. Reverting configuration must
// never silently redirect a previously isolated workspace to a shared gateway.
export function tenantRouting(db,env=process.env){
  const enabled=env.LORD_PRIVATE_BROWSER==='1';
  const selection=(env.LORD_TENANT_OWNERS||'').trim();
  const all=enabled&&selection==='*';
  const live=env.LORD_TENANT_LIVE==='1';
  if(live&&!all)throw Error('Live isolation must include all users');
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
  if(enabled)db.exec('CREATE TABLE IF NOT EXISTS isolated_owners(owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE)');
  // A web-only release must not migrate a live database. A worker started
  // before enrollment still has to notice owners added by the web service.
  const exists=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='isolated_owners'");
  let lookup;
  function enrolled(id){
    if(!lookup){
      if(!exists.get())return false;
      lookup=db.prepare('SELECT 1 FROM isolated_owners WHERE owner=?');
    }
    return Boolean(lookup.get(id));
  }
  const enroll=enabled&&db.prepare('INSERT OR IGNORE INTO isolated_owners(owner) SELECT id FROM users WHERE id=?');
  // Once production has opted in, even an old worker cannot send future
  // registrations to the legacy gateway during a partial rollback.
  if(live)db.exec(`CREATE TRIGGER IF NOT EXISTS isolate_new_accounts AFTER INSERT ON users BEGIN
    INSERT OR IGNORE INTO isolated_owners(owner) VALUES(NEW.id);
  END;`);
  if(enabled){
    if(all)db.exec('INSERT OR IGNORE INTO isolated_owners(owner) SELECT id FROM users');
    else for(const id of ids)enroll.run(id);
  }
  function allowed(user){return Boolean(enabled&&user?.id&&(selection==='*'||ids.has(user.id)))}
  function remember(id){
    if(allowed({id})&&!enrolled(id))enroll.run(id);
  }
  function route(id){
    if(allowed({id}))return dedicated;
    return enrolled(id)?null:shared;
  }
  const routing={enabled,all,live,allowed,remember,route,online:Boolean(shared||dedicated)};
  if(live)Object.defineProperty(routing,'capacityKey',{value:secret});
  return routing;
}
