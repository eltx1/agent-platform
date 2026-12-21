// The first configured Google deployment closes public password enrollment once.
// An explicit administrator choice always wins, even if Google goes offline.
export function registrationPolicy(db, googleEnabled) {
  db.exec(`CREATE TABLE IF NOT EXISTS registration_policy (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), revision INTEGER NOT NULL
  )`);
  if(googleEnabled)db.exec('INSERT OR IGNORE INTO registration_policy VALUES (1,0,1)');
  const read=db.prepare('SELECT enabled,revision FROM registration_policy WHERE singleton=1');
  const get=()=>{
    const row=read.get();
    return {passwordSignup:row?Boolean(row.enabled):true,revision:row?.revision??0};
  };
  const set=(actor,{passwordSignup,revision})=>{
    if(typeof passwordSignup!=='boolean'||!Number.isSafeInteger(revision)||revision<0)
      throw Object.assign(Error('invalid'),{status:400,code:'invalid'});
    db.exec('BEGIN IMMEDIATE');
    try{
      if(get().revision!==revision)
        throw Object.assign(Error('policy_changed'),{status:409,code:'policy_changed'});
      db.prepare('INSERT OR REPLACE INTO registration_policy VALUES (1,?,?)').run(+passwordSignup,revision+1);
      db.prepare('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)')
        .run(actor,'password-signup',passwordSignup?'on':'off',Date.now());
      db.exec('COMMIT');
      return get();
    }catch(error){
      if(db.isTransaction)db.exec('ROLLBACK');
      throw error;
    }
  };
  return {get,set};
}
