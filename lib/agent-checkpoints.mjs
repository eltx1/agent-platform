// Private material is never included in the task response or passed back
// through the tool-enabled broker. A checkpoint is scoped to one immutable job.
export function checkpoints(db){
  db.exec(`CREATE TABLE IF NOT EXISTS agent_checkpoints(
    job TEXT PRIMARY KEY REFERENCES agent_jobs(id) ON DELETE CASCADE,
    owner TEXT NOT NULL, attempt INTEGER NOT NULL, stage TEXT NOT NULL,
    saved INTEGER NOT NULL, body TEXT NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS clear_checkpoint AFTER UPDATE OF state ON agent_jobs
    WHEN NEW.state IN ('complete','cancelled') BEGIN
      DELETE FROM agent_checkpoints WHERE job=NEW.id;
    END;`);
  const save=db.prepare(`INSERT OR REPLACE INTO agent_checkpoints
    SELECT id,owner,updated,?,?,? FROM agent_jobs
    WHERE id=? AND owner=? AND updated=? AND state='running'`);
  const get=db.prepare('SELECT * FROM agent_checkpoints WHERE job=? AND owner=?');
  const exists=name=>db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
  function external(id,owner){
    // Even an approved click followed by a lost acknowledgement might have
    // committed. Never interpret an approval as a provider receipt.
    return !!(exists('agent_action_releases')&&db.prepare(`SELECT 1 FROM agent_action_releases a
      JOIN agent_jobs j ON j.id=a.job WHERE j.owner=? AND a.job=? LIMIT 1`).get(owner,id)||
      exists('task_reviews')&&db.prepare(`SELECT 1 FROM task_reviews
        WHERE owner=? AND job=? AND kind='tool' AND state='approved' LIMIT 1`).get(owner,id));
  }
  function write({id,owner,updated},stage,data){
    const body=JSON.stringify(data);
    if(body.length>512000||!save.run(stage,Date.now(),body,id,owner,updated).changes)throw Error('Inactive checkpoint');
  }
  function clear(id,owner){
    db.prepare('DELETE FROM agent_checkpoints WHERE job=? AND owner=?').run(id,owner);
  }
  function summary(id,owner){
    const row=get.get(id,owner);
    return row?{stage:row.stage,saved:row.saved}:undefined;
  }
  return {write,clear,external,summary,read:(id,owner)=>{
    const row=get.get(id,owner);
    if(!row)return;
    const data=JSON.parse(row.body);
    if(typeof data.raw!=='string'||!data.raw.trim()||data.raw.length>64000)throw Error('Invalid checkpoint');
    return data;
  }};
}
