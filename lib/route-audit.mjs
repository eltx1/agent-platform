import {targetList} from './price-evidence.mjs';

// evaluationLink verifies the signature before writing evaluation_status.
// Use the same freshness and skew windows as provider quota inspection. This
// is the latest catalog, not a reconstruction of an earlier routing decision.
function inventory(db,now){
  const unknown={inventoryFresh:false,globalFallbackOff:null,emergencyFallbackOff:null,aliases:[],models:[]};
  try{
    const row=db.prepare(`SELECT at,report FROM evaluation_status
      WHERE id=1 AND at BETWEEN ? AND ? AND length(CAST(report AS BLOB))<=262144`).get(now-600000,now+60000);
    if(!Number.isSafeInteger(row?.at)||row.at<0)return unknown;
    const {targets,lab}=JSON.parse(row.report);
    if(typeof lab?.token!=='string'||!/^[a-f0-9]{64}$/.test(lab.token)||!Array.isArray(targets)||
       !targets.length||targets.length>256)return unknown;
    const trusted=targetList(targets);
    if(trusted.length!==targets.length)return unknown;
    const combos=new Set(trusted.flatMap(t=>t.routes)),direct=new Set(trusted.map(t=>t.model));
    // A collision, a stale alias or a missing target stays unknown. Never
    // infer a direct selection from punctuation or the resolved backend.
    return {inventoryFresh:true,aliases:[...combos].filter(name=>!direct.has(name)),
      models:[...direct].filter(name=>!combos.has(name)),
      globalFallbackOff:typeof lab.globalFallback==='boolean'?!lab.globalFallback:null,
      emergencyFallbackOff:typeof lab.fallbackOff==='boolean'?lab.fallbackOff:null};
  }catch{return unknown}
}

// Count settled ledger rows in [since,now]. No raw identifiers in the result.
// A relay without a positive combo signal is not evidence of a direct call.
// A positive fallback count is a call with a reported retry, not evidence of
// an emergency redirect, a specific destination, a charge or a free account.
export function routeAudit(db,since,now){
  if(!Number.isSafeInteger(since)||!Number.isSafeInteger(now)||since<0||now<since)return null;
  try{
    const {aliases,models:direct,...state}=inventory(db,now);
    const joins=[];
    // Old sidecars without one row per work key cannot safely join the ledger.
    function sidecar(table,alias,...fields){
      const cols=db.prepare('SELECT name,pk FROM pragma_table_info(?)').all(table);
      if(!cols.some(c=>c.name==='work'&&c.pk===1)||cols.some(c=>c.pk>1)||
        !fields.every(k=>cols.some(c=>c.name===k)))return false;
      joins.push('LEFT JOIN '+table+' '+alias+' USING(work)');
      return true;
    }
    const relay=sidecar('relay_timings','r','combo');
    const observations=sidecar('model_observations','m','model','fallbacks');
    // Follow the finance report's source order. Observations rotate earlier
    // than accepted ledger rows, so retain archived attribution when present.
    const models=[
      sidecar('ai_omni_costs','o','model')?'o.model':'NULL',
      observations?'m.model':'NULL',
      sidecar('finance_models','f','model')?'f.model':'NULL',
      sidecar('ai_call_identity','i','resolved','fingerprint')?"CASE WHEN i.fingerprint!='' THEN i.resolved END":'NULL'
    ];
    const counts=db.prepare(`WITH recent AS MATERIALIZED (
        SELECT work,route FROM ai_ledger WHERE created BETWEEN ? AND ? LIMIT 50001)
      SELECT count(*) total,
        count(*) FILTER(WHERE length(trim(coalesce(${models.join(',')})))>0) resolved,
        count(*) FILTER(WHERE l.route COLLATE BINARY IN (SELECT value FROM json_each(?))) comboSelections,
        count(*) FILTER(WHERE l.route COLLATE BINARY IN (SELECT value FROM json_each(?))) directSelections,
        ${relay?'count(*) FILTER(WHERE r.combo=1)':'NULL'} observedCombos,
        ${observations?"count(*) FILTER(WHERE typeof(m.fallbacks)='integer' AND m.fallbacks>0)":'NULL'} observedFallbacks
      FROM recent l ${joins.join(' ')} HAVING count(*)<=50000`).get(since,now,JSON.stringify(aliases),JSON.stringify(direct));
    if(!counts)return null;
    return {...state,...counts,unresolved:counts.total-counts.resolved,
      unknownSelections:counts.total-counts.comboSelections-counts.directSelections};
  }catch{return null}
}
