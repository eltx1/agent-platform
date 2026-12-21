// HTTP-only cookie and server record expire together. Never refresh deleted
// sessions or extend sessions created before this policy was installed.
const day=86400000;
export function memberSessions(db){
  db.exec(`CREATE TABLE IF NOT EXISTS signins(
    token TEXT PRIMARY KEY REFERENCES sessions(token) ON DELETE CASCADE,
    started INTEGER NOT NULL, last_seen INTEGER NOT NULL, device TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS sessions_by_user ON sessions(user,expires)`);
  const run=(q,...p)=>db.prepare(q).run(...p);
  function start(key,user,ua='',admin=false,now=Date.now()){
    const device=/Android/i.test(ua)?'Android':/iPhone|iPad|iPod/i.test(ua)?'iOS':/Macintosh/i.test(ua)?'Mac':/Windows/i.test(ua)?'Windows':'Web';
    const days=admin?7:90;
    db.exec('SAVEPOINT start_session');
    try{
      run('DELETE FROM sessions WHERE expires<=?',now);
      run('INSERT INTO sessions VALUES(?,?,?)',key,user,now+days*day);
      run('INSERT INTO signins VALUES(?,?,?,?)',key,now,now,device);
      db.exec('RELEASE start_session');
    }catch(e){db.exec('ROLLBACK TO start_session; RELEASE start_session');throw e}
    return days*86400;
  }
  function touch(key,user,admin,now=Date.now()){
    const s=db.prepare('SELECT * FROM sessions JOIN signins USING(token) WHERE user=? AND token=? AND expires>?').get(user,key,now);
    if(!s||now-s.last_seen<3600000)return;
    const expiry=Math.min(s.started+(admin?7:180)*day,now+90*day);
    const extend=!admin&&s.expires-now<76*day&&expiry>s.expires;
    run('UPDATE signins SET last_seen=? WHERE token=?',now,key);
    if(extend&&run('UPDATE sessions SET expires=? WHERE token=? AND user=? AND expires=? AND expires>?',expiry,key,user,s.expires,now).changes)
      return Math.floor((expiry-now)/1000);
  }
  const list=(key,user,now=Date.now())=>db.prepare(`SELECT coalesce(device,'Web') device,last_seen,expires,token=? AS current
    FROM sessions LEFT JOIN signins USING(token) WHERE user=? AND expires>? ORDER BY current DESC, last_seen DESC LIMIT 50`).all(key,user,now);
  function others(key,user,now=Date.now()){
    return db.prepare(`DELETE FROM sessions WHERE user=? AND token<>? AND EXISTS(
      SELECT 1 FROM sessions WHERE token=? AND user=? AND expires>?) RETURNING token`).all(user,key,key,user,now).map(x=>x.token);
  }
  return {start,touch,list,others};
}
