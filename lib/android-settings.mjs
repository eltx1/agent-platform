// This endpoint is public only for the small, non-identifying policy fetched by the app.
const flags=['analytics','screens','notifications'];
function reject(status,code){throw Object.assign(Error(code),{status,code})}
export function androidSettings(db,admin){
  db.exec('CREATE TABLE IF NOT EXISTS android_settings (id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, analytics INTEGER NOT NULL, screens INTEGER NOT NULL, notifications INTEGER NOT NULL); INSERT OR IGNORE INTO android_settings VALUES(1,0,1,1,1)');
  const get=()=>{
    const row=db.prepare('SELECT * FROM android_settings WHERE id=1').get();
    return {version:row.version,analytics:!!row.analytics,screens:!!row.screens,notifications:!!row.notifications};
  };
  function requireAdmin(user){if(!user||!admin(user))reject(403,'forbidden')}
  function write(user,input){
    requireAdmin(user);
    if(!input||!Number.isSafeInteger(input.version)||input.version<0||Object.keys(input).length!==4||
       !flags.every(f=>typeof input[f]==='boolean')||(!input.analytics&&input.screens))reject(400,'invalid');
    db.exec('BEGIN IMMEDIATE');
    try{
      const result=db.prepare('UPDATE android_settings SET version=version+1,analytics=?,screens=?,notifications=? WHERE id=1 AND version=?')
        .run(...flags.map(k=>Number(input[k])),input.version);
      if(result.changes!==1)reject(409,'stale');
      const info=get();
      db.prepare('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)')
        .run(user.id,'android','v'+info.version+' '+flags.filter(k=>info[k]).join(' '),Date.now());
      db.exec('COMMIT');
      return info;
    }catch(error){db.exec('ROLLBACK');throw error}
  }
  return {get,read(user){requireAdmin(user);return get()},write};
}
