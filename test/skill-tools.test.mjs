import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {skillData,templateFields,renderTemplate,comparisonFiles} from '../public/skill-tools.js';
import {workOperation} from '../infra/tenant/native-work.mjs';
import {skills} from '../infra/tenant/native-skills.mjs';
import {approvedSkills,validatePlan} from '../lib/task-controls.mjs';

test('CSV execution uses weighted totals, decimal arithmetic and never transmits header values, identifiers or raw cells',()=>{
  const report=skillData('private,requests,matched,impressions,revenue,currency\nSECRET,100,95,80,0.30,USD\n"=SUM(1,2)",900,700,620,0.1,USD','ad-yield');
  assert.deepEqual(report,{rows:2,requests:'1000',matched:'795',impressions:'700',revenue:'0.4',matchPercent:'79.5000',
    impressionsPerRequestPercent:'70.0000',eCPM:'0.5714'});
  assert.doesNotMatch(JSON.stringify(report),/private|SECRET|USD|SUM/);
  const ads=skillData('impressions,clicks,conversions,cost,revenue\n٤٠,٢,٠,٠٫٠٥,0.15','campaign');
  assert.equal(ads.costPerConversion,null);
  assert.equal(ads.costPerClick,'0.0250');
  assert.equal(ads.clickThroughPercent,'5.0000');
  assert.equal(ads.returnOnAdSpend,'3.0000');
  const shares=skillData('revenue,adjustments,publisher\n1.2,0.20,0.8\n2.000001,0.000001,1.60','publisher');
  assert.equal(shares.net,'3');assert.equal(shares.company,'0.6');assert.equal(shares.publisherPercentOfNet,'80.0000');
  const funnel=skillData('visits,leads,orders\n120,4,1','metrics');
  assert.equal(funnel.visitToOrderPercent,'0.8333');assert.equal(funnel.leadToOrderPercent,'25.0000');
  const quality=skillData('name,comment\n"fixed","foo,bar"\n"fixed","foo,bar"\n"empty",','quality');
  assert.deepEqual(quality,{rows:3,columns:2,blankCells:1,rowsWithBlanks:1,exactRepeatRows:1});
});

test('CSV rejects ambiguous totals, mixed currencies, malformed amounts, invalid publisher payments and oversized files',()=>{
  for(const csv of [
    'revenue,adjustments,publisher\n1.2,0.5,0.99',
    'revenue,adjustments,publisher\n1,0,=1+0',
    'revenue,adjustments,publisher\n1,0,0.0000001',
    'revenue,adjustments,publisher\n1,0,-1',
    'revenue,adjustments,publisher,currency\n1,0,1,EUR\n1,0,1,USD',
    'revenue,adjustments,publisher,Revenue\n1,0,1,2',
    'revenue,adjustments,publisher,gross\n1,0,1,2',
    'revenue,adjustments,publisher\n1,,0.8'
  ])assert.throws(()=>skillData(csv,'publisher'));
  assert.throws(()=>skillData('visits,leads,orders\n1.20,0,0','metrics'));
  assert.throws(()=>skillData('a,b\n1,2','constructor'));
  assert.throws(()=>skillData('a,b\n'+'a'.repeat(524288)+',3','quality'));
  assert.throws(()=>skillData('a,b\n'+'1,2\n'.repeat(10001),'quality'));
});

test('template substitution keeps Arabic labels, repeated variables and metacharacters literal, without expanding nested input',()=>{
  const template='اكتب عن {{العميل}} في {{period}} ثم راجع {{العميل}}';
  assert.deepEqual(templateFields(template),['العميل','period']);
  assert.throws(()=>renderTemplate(template,new Map()),/missing/);
  const values=new Map([['العميل','{{period}} $&'],['period','April']]);
  assert.equal(renderTemplate(template,values),'اكتب عن {{period}} $& في April ثم راجع {{period}} $&');
  assert.equal(renderTemplate('unchanged',new Map()),'unchanged');
  assert.throws(()=>renderTemplate(template,new Map([...values,['period','x'.repeat(1480)]])),/length/);
  assert.throws(()=>renderTemplate(Array.from({length:11},(_,i)=>'{{n'+i+'}}').join(''),values),/fields/);
});

test('native skill-creator is review-only and every approved guide requires current bundled provenance and eligibility',async()=>{
  assert.ok(approvedSkills.includes('skill-creator'));
  for(const skill of approvedSkills){
    const job={workspaceId:randomUUID(),role:'platform',action:'run.guide',skill};
    const filePath='/app/skills/'+skill+'/SKILL.md',calls=[];
    const entry={name:skill,skillKey:skill,source:'openclaw-bundled',bundled:true,modelVisible:true,eligible:true,
      disabled:false,blockedByAllowlist:false,blockedByAgentFilter:false,filePath,missing:{bins:[],anyBins:[],config:[],env:[],os:[]}};
    const rpc=async(method,args)=>{
      calls.push(method);assert.equal(args.agentId,'platform');
      if(method==='skills.status')return {skills:[entry],agentId:'platform',workspaceDir:'/home/node/.openclaw/workspace'};
      assert.equal(args.path,filePath);
      return {name:skill,path:filePath,content:'Text instructions'};
    };
    validatePlan({skill},'platform',()=>true);
    assert.throws(()=>validatePlan({skill},'platform',k=>k!=='executeSkills'),/forbidden/);
    if(['python-debugpy','node-inspect-debugger','meme-maker','create-blobster'].includes(skill))
      await assert.rejects(workOperation(job,rpc,skills),/Guide requires review/);
    else assert.deepEqual(await workOperation(job,rpc,skills),{guide:'Text instructions'});
    assert.deepEqual(calls,['skills.status','skills.files.get']);
    entry.eligible=false;
    await assert.rejects(workOperation(job,rpc,skills));
    entry.eligible=true;entry.source='openclaw-managed';
    await assert.rejects(workOperation(job,rpc,skills));
    assert.equal(calls.filter(x=>x==='skills.files.get').length,1);
  }
  for(const skill of ['healthcheck','clawhub','create-template','tmux'])assert.throws(()=>validatePlan({skill},'platform',()=>true));
});

test('repeat comparisons keep exact decimal strings, omit unrelated columns and reject mixed currencies',()=>{
  const input={key:'site',amount:'gross'};
  const first='site,gross,currency,contact\n"example, inc.",9007199254740992.000000000001,USD,private@example.com';
  const next='gross,contact,currency,site\n"12,345.01",do not disclose,usd,"example, inc."';
  const files=comparisonFiles([first,next],input);
  assert.deepEqual(files,[
    {name:'baseline.csv',content:'site,gross\n"example, inc.",9007199254740992.000000000001'},
    {name:'new.csv',content:'site,gross\n"example, inc.","12,345.01"'}
  ]);
  assert.throws(()=>comparisonFiles([first,next.replace('usd','EUR')],input),/mixed_currencies/);
  assert.throws(()=>comparisonFiles([first,next.replace('contact','Site')],input));
  assert.throws(()=>comparisonFiles([first,next.replace('gross','net')],input));
  assert.throws(()=>comparisonFiles([first,'site,gross\n'+'x'.repeat(24000)+',0'],input),/document_long/);
});

test('reviewed examples cover every Lord skill in both languages and default to safe text for unpinned publishers',async()=>{
  const {skillExample,skillSearch}=await import('../public/skill-tools.js');
  const {guides}=await import('../lib/lord-guides.mjs');
  const examples=guides.map(skillExample);
  const fallback=skillExample({publisher:'fake',slug:'campaign'});
  for(const index of [2,3]){
    const prompts=examples.map(x=>x[index]);
    assert.equal(new Set(prompts).size,guides.length);
    assert.ok(prompts.every(s=>s.length>45&&s.length<=1500&&s!==fallback[index]));
  }
  for(const slug of ['decision-matrix','prd-template','root-cause-analysis','markdown-table-generator','release-notes','professional-email-writer']){
    assert.deepEqual(skillExample({slug}),fallback);
    assert.notDeepEqual(skillExample({slug,pinned:true}),fallback);
  }
  assert.deepEqual(skillExample({slug:'campaign',en:'Campaign',publisher:'another'}),fallback);
  assert.deepEqual(skillExample({slug:'constructor',pinned:true}),fallback);
  assert.equal(skillSearch('  إِعْـلانات  ٣٤۲ '),'اعلانات 342');
  assert.equal(skillSearch('Break_Even-Analysis'),'break even analysis');
});

test('local suggestions adapt to new catalog entries, collapse identical guides, ignore untrusted bodies and never auto-select',async()=>{
  const {suggestGuides}=await import('../public/skill-tools.js');
  const budget={id:'current',sha:'a',slug:'break-even',en:'Break-even analysis',ar:'نقطة التعادل',publisher:'Lord AI'};
  const other={id:'future',sha:'b',slug:'other',ar:'صياغة قانونية',en:'Documents',summary:'نقطة التعادل',body:'نقطة التعادل'};
  const labels=x=>[x.ar,x.en],list=[other,budget,{...budget,id:'copy'}];
  assert.deepEqual(suggestGuides('عايز أعرف نُقطة التعادل',list,labels),[budget]);
  assert.deepEqual(suggestGuides('Calculate break-even',list,labels),[budget]);
  assert.deepEqual(suggestGuides('صياغة قانونية',list,labels),[other]);
  assert.deepEqual(suggestGuides('نقطة التعادل',[other],labels),[]);
  assert.deepEqual(suggestGuides('اكتب طلب',list,labels),[]);
});
