// Pinned descriptor inventory, generated from openclaw/openclaw at
// d2bdde99bd3e4ff2907e70c001901982f83492ce (v2026.12.6), files
// src/gateway/methods/core-descriptors{,.appended}.ts. One row per RPC
// family. Each suffix has a scope code, optional * (advertise:false), then
// the remainder of the name or - for a bare name. Wire index v1 sorts by
// family then suffix, using ordinal order. See test/native-catalog.test.mjs.
const scopes={
  r:'operator.read',w:'operator.write',a:'operator.admin','!':'operator.approvals',
  q:'operator.questions',d:'dynamic',t:'operator.talk',n:'node',p:'operator.pairing',
  s:'operator.sessions.read',x:'operator.sessions.write'
};
const manifest=`agent d- ridentity.get wwait
agents aavatar.generate acreate adelete rfiles.get rfiles.list afiles.set rlist aupdate rworkspace.get rworkspace.list
approval !get !history !resolve
artifacts rdownload rget rlist
assistant r*media.get
attach agrant arevoke
audit ractivity.list rlist rrun.inspect
backup arecordOutcome rstatus
board waction rdata.read wevent rget rprompt.authorize wupdate rwidget.appView !widget.grant wwidget.put
canvas rdocument.preview rdocument.view
catalog rbrowse rsearchKeywords
channels alogout dpairing.approve ppairing.dismiss ppairing.list astart rstatus astop
chat wabort rhistory a*inject rmessage.get rmetadata wpendingInputs.dismiss spendingInputs.own wpredict wsend rstartup wsteerNow wtoolTitles
commands rlist
computer winvoke rstatus
config aapply rget a*openFile apatch rschema rschema.lookup aset
connect a*-
controlUi rgithubDetail rgithubPreview rlinkPreview rsessionPreview rsessionPullRequests.checks rsessionPullRequests.subscribe
conversations alist asend aturn aturn.cancel
cron racknowledgeFailure aadd abind rget rhistory rlist aremove arun rruns ascratch.get ascratch.set rstatus aupdate
debugProxy acapture
desktop alaunch aobserve arelease
device ppair.approve a*pair.code ppair.list ppair.reject ppair.remove ppair.rename a*pair.setupCode a*pair.setupStatus rscopes.requestUpgrade rscopes.waitUpgrade ptoken.revoke ptoken.rotate
diagnostics rcapabilities acpuProfile aheapProfile aheapSnapshot rlanes rstability
doctor wmemory.backfillDreamDiary wmemory.dedupeDreamDiary rmemory.dreamDiary wmemory.repairDreamingArtifacts wmemory.resetDreamDiary wmemory.resetGroundedShortTerm rmemory.status
environments aadoptSuggestedProfile acreate adestroy dlist aprepare asession.create asession.destroy asession.exec rsession.status rstatus
exec !approval.get !approval.grants.list !approval.grants.revoke !approval.list !approval.request !approval.resolve !approval.waitDecision aapprovals.get aapprovals.native.commit aapprovals.node.get aapprovals.node.set aapprovals.set
factory a*githubPublication.redeem
fs dlistDir
gateway ridentity.get rrestart.preflight arestart.request astop.request asuspend.handoff asuspend.prepare asuspend.resume rsuspend.status
health r-
hooks rstatus
last-heartbeat r-
logs rtail
mcp wapp.callTool wapp.discover wapp.formResource wapp.launch rapp.listResourceTemplates rapp.listResources rapp.listTools wapp.mention rapp.modelContext wapp.onboard rapp.openFile rapp.readResource wapp.removeModelContext wapp.settings rapp.subscribeResource rapp.unsubscribeResource wapp.updateModelContext rapp.view wapp.writeResource aauthLogin aauthLogout rauthStatus revents.list
memory rget rsearch asearch.owner rstatus
mentions rdismiss rlist
message waction
migrations amemory.apply amemory.plan
models aauthLogin aauthLogout aauthOrderSet aauthProfileRename aauthRefresh aauthSetApiKey rauthStatus rlist aprobe
nativeHook a*invoke
node rdescribe nevent dinvoke ninvoke.progress ninvoke.result rlist ppair.approve ppair.list ppair.reject ppair.remove npending.ack npending.drain wpending.enqueue npending.pull npluginSurface.refresh npluginTools.update prename n*runnerInventory.update nskills.update
openclaw !approval.list achanges.list achat achat.history asetup.activate asetup.activate.start asetup.auth.start asetup.auto asetup.detect asetup.options asetup.prepare.start asetup.runtime.start asetup.verify
openclawId raccount aauthority apeople rstatus
plugin !approval.list !approval.request !approval.resolve !approval.waitDecision rsurface.refresh
plugins rcatalog.browse rcatalog.categories rcatalog.get rcontrolUi.list acontrolUi.reload rcontrolUi.report acontrolUi.status acredentials.inspect rinspect ainstall rlist arefresh areload rsearch dsessionAction asetEnabled rskills.read ruiDescriptors auninstall
poll w*-
portal wclose rlist wopen wsession.close wsession.list wsession.open
presence sactivity rquery
progressCard rget wput wrefresh
projects wadd rcheckoutOptions rlist wmoveSession wmoveSessionOptions aregister aremove arename wsearchRemote
push w*test rweb.preferences.get wweb.preferences.set w*web.subscribe w*web.test w*web.unsubscribe w*web.vapidPublicKey
question qget qlist qrequest qresolve qwaitAnswer
secrets areload aresolve astore.allowedHosts astore.delete astore.import astore.list astore.set
send w-
session rdiscussion.info wdiscussion.open wmembers.add rmembers.list rmembers.listEvidence wmembers.remove wmembers.setAccess wpublicShare.set rreactions.list wreactions.set wsuggestions.add rsuggestions.list wsuggestions.resolve wtyping wvisibility.set
sessions wabort wactivitySummary.ensure wassignOwner rbranches.list abranches.switch wcatalog.archive wcatalog.continue wcatalog.import rcatalog.list rcatalog.read rcatalog.resolve scatalog.route acatalog.startTerminal acleanup acompact rcompanion.ask wcompanion.reset rcompanion.state dcreate ddelete rdescribe rdiff ddispatch rfiles.assets rfiles.download rfiles.get rfiles.list rfiles.preview rfiles.preview.release afiles.reveal afiles.set rfiles.stat wfork r*get dgithub.action wgithub.confirm rgithub.options xgithub.publish rgithub.readiness rgithub.status wgoal.clear wgoal.update wgroups.create wgroups.defaults wgroups.delete rgroups.list wgroups.put wgroups.rename wgroups.update rlist rmessages.subscribe rmessages.unsubscribe dmove robserver.visibility dpatch dpatchMany apluginPatch rpreview rprocesses.list wprocesses.stop wproviderReview.continue wreclaim areset r*resolve arewind rsearch wsend rsetInvolvement w*steer wsteerActive wsteerTarget astorage.run astorage.status rsubscribe wtitle.prepare r*usage r*usage.logs r*usage.timeseries rviewers.set
set-heartbeats a-
skills nbins rcategories acurator.pin acurator.restore rcurator.status acurator.unpin rdetail rfiles.get ainstall wlibrary.activate wlibrary.import rlibrary.list wlibrary.mutate rlibrary.read wlibrary.save wlibrary.upload aproposals.apply aproposals.create aproposals.evaluate rproposals.events.list aproposals.historyScan rproposals.historyStatus rproposals.inspect rproposals.list aproposals.quarantine aproposals.reject aproposals.requestRevision aproposals.revise aproposals.update rsearch rsecurityVerdicts rskillCard rstatus aupdate aupload.begin aupload.chunk aupload.commit
status r-
storage rlocations.list rlocations.probe
system rinfo
system-event a-
system-presence s-
talk rcatalog tclient.close tclient.create tclient.say tclient.steer tclient.toolCall tclient.transcript dconfig tmode tsession.acknowledgeMark tsession.appendAudio tsession.cancelOutput tsession.close tsession.create tsession.steer tsession.submitToolResult tspeak tvoice.complete tvoice.get tvoice.set
taskSuggestions aaccept wcreate wdismiss rlist
templates aadd.apply radd.plan aadd.status rcatalog.detail rcatalog.preview rcatalog.search adrafts.create adrafts.publish adrafts.read adrafts.review adrafts.save adrafts.signIn
terminal aattach aclose ainput alist aopen aresize aupload
themes rget wimport rlist wset
toolUsage aimport areset astatus
tools rcatalog reffective agithub.authorize.cancel agithub.authorize.poll agithub.authorize.start agithub.configure s*github.read s*github.search rgithub.status winvoke
transcripts rexport rget rlist rstatus wsummarize
tts wconvert wdisable wenable rpersonas rproviders wsetPersona wsetProvider wspeak rstatus
ui wcommand rcommand.result
update a*handoffSentinel ahold arecovery.cleanup areport arun aruns.get aruns.list astatus
usage rcost rstatus
users wauthConnect.answer wauthConnect.cancel wauthConnect.catalog wauthConnect.start wauthConnect.status rbackground.get wbackground.remove wbackground.upload schannelIdentity rgithub.authorize.cancel rgithub.authorize.poll rgithub.authorize.start rgithub.disconnect rgithub.status alinkAuthProfile alinkChannelIdentity alinkEmail rlist rlistAuthLinks alistChannelIdentities rlistModelAccounts rmentionable amerge rpersonalFile.get rpersonalFile.set rprefs.get rprefs.set wselectModelAccount rself rsetAvatar rsetDisplayName asetRole wunlinkAuthProfile aunlinkChannelIdentity
voicewake rget rrouting.get wset
wake w-
web a*login.start a*login.wait
webSearch rstatus atest
wizard acancel anext astart astatus
worker adesktop.launch adesktop.observe
worktrees wbranches wcreate agc wlist arecoverFile arecoverRemoval aremove arestore aretireSnapshot wsessionOwners`;

// This mapping describes the paths called in this release. A static binding
// is independent of runtime discovery and successful authorization.
const bindings=new Map();
for(const [surface,list] of Object.entries({
  handshake:'connect',
  inspection:'health agents.list tools.catalog sessions.list cron.status channels.status node.list plugins.list usage.cost sessions.usage tts.status webSearch.status status diagnostics.lanes diagnostics.stability doctor.memory.status backup.status hooks.status',
  skills:'skills.status skills.files.get',
  work:'tools.invoke memory.search sessions.abort',
  pairing:'channels.start channels.stop channels.pairing.list channels.pairing.approve channels.pairing.dismiss device.pair.list device.pair.approve device.pair.reject node.pair.list node.pair.approve node.pair.reject node.pair.remove',
  talk:'talk.session.create talk.session.appendAudio talk.session.cancelOutput talk.session.close',
  files:'agents.files.get agents.files.set',
  sessions:'sessions.describe tools.effective sessions.usage.timeseries sessions.branches.list chat.history sessions.patch sessions.goal.clear sessions.goal.update sessions.branches.switch sessions.rewind sessions.compact'
})){
  for(const name of list.split(' '))bindings.set(name,surface);
}
export const descriptors=manifest.split('\n').flatMap(line=>{
  const [family,...items]=line.split(' ');
  return items.map(item=>{
    const scope=scopes[item[0]],hidden=item[1]==='*',suffix=item.slice(hidden?2:1);
    const name=family+(suffix==='-'?'':'.'+suffix);
    return {name,family,scope,hidden,surface:bindings.get(name)||'reference'};
  });
});

function groups(t){return [
  [t('البوابة والتشخيص','Gateway and diagnostics'),'health status diagnostics logs connect gateway system system-presence system-event presence debugProxy'],
  [t('تشغيل الخادم','Server operations'),'openclaw wizard config secrets update migrations backup storage'],
  [t('الإيجنتات والقوالب','Agents and templates'),'agent agents templates'],
  [t('المشاريع والتطوير','Projects and development'),'projects worktrees environments fs terminal factory'],
  [t('الجلسات والمشاركة','Sessions and sharing'),'sessions session attach mentions'],
  [t('المحادثة والتفاعل','Chat and interaction'),'chat conversations commands question taskSuggestions progressCard transcripts artifacts'],
  [t('الذاكرة والبحث','Memory and search'),'doctor memory webSearch'],
  [t('النماذج والاستهلاك','Models and usage'),'models usage toolUsage'],
  [t('الأدوات والمهارات والإضافات','Tools, skills and plugins'),'tools skills plugin plugins catalog mcp'],
  [t('الجدولة والأحداث','Schedules and events'),'cron wake set-heartbeats last-heartbeat hooks nativeHook'],
  [t('القنوات والرسائل','Channels and messaging'),'channels web message send poll push'],
  [t('الهوية والموافقات','Identity and approvals'),'users openclawId approval exec audit'],
  [t('الأجهزة والشاشة','Devices and screen'),'device node computer worker desktop'],
  [t('الصوت والوسائط','Voice and media'),'talk tts voicewake assistant'],
  [t('العرض واللوحات','Views and boards'),'ui controlUi canvas board portal themes']
]}

export function catalogRows(data){
  if(data?.version!==1||typeof data.reported!=='string'||!/^[a-f0-9]{145}[0-7]$/.test(data.reported)||
     !Number.isSafeInteger(data.checkedAt)||data.checkedAt<=0||data.checkedAt>8640000000000000||
     !(data.engineVersion===null||typeof data.engineVersion==='string'&&/^\d{4}\.\d{1,2}\.\d{1,2}(?:-\d{1,5})?$/.test(data.engineVersion)))
    throw Error('unverified');
  return descriptors.map((row,i)=>({...row,reported:!!(parseInt(data.reported[i>>2],16)&(1<<(i%4)))}));
}
const el=(tag,text='',cls='')=>{
  const node=document.createElement(tag);node.className=cls;node.textContent=text;return node;
};
function results(root,rows,t){
  const filters=el('div','','suite-row'),summary=el('small'),body=el('div','','engine-result');
  summary.setAttribute('role','status');
  const surfaces={
    handshake:t('اتصال البوابة','Gateway handshake'),inspection:t('فحص البوابة','Gateway inspection'),
    work:t('البحث والذاكرة وإيقاف المهام','Research, memory search and task control'),
    pairing:t('القنوات والأجهزة','Channels and devices'),
    talk:t('المحادثات الصوتية','Voice conversations'),
    skills:t('مهارات الإيجنت','Agent skills'),files:t('التفضيلات والهوية والذاكرة','Preferences, identity and memory'),
    sessions:t('إدارة جلسة المشروع','Project session controls'),reference:t('للمرجع فقط','Reference only')
  };
  function add(label,field){
    const wrap=el('label',label);wrap.append(field);filters.append(wrap);return field;
  }
  function select(label,all,options){
    const field=add(label,el('select'));
    for(const [value,text] of [['',all],...options])field.add(new Option(text,value));
    field.onchange=draw;
    return field;
  }
  const query=add(t('بحث في العمليات','Search methods'),el('input'));
  query.type='search';query.placeholder='sessions.list';query.dir='ltr';query.oninput=draw;
  const states={reported:t('معلنة','Reported'),missing:t('لم تُعلن','Unreported')};
  const state=select(t('إعلان البوابة','Discovery'),t('الكل','All'),Object.entries(states));
  const scope=select(t('نطاق الصلاحية','Required scope'),t('كل الصلاحيات','All scopes'),
    Object.values(scopes).sort().map(s=>[s,s]));
  const surface=select(t('استخدام المنصة','Platform use'),t('كل الاستخدامات','All uses'),[
    ['wired',t('كل العمليات التي يستدعيها لورد','All methods called by Lord AI')],...Object.entries(surfaces)
  ]);
  const sections=groups(t).map(([title,list])=>{
    const names=new Set(list.split(' '));return {title,items:rows.filter(r=>names.has(r.family))};
  });
  function draw(){
    body.replaceChildren();
    const q=query.value.trim().toLowerCase();
    const uses=row=>surface.value==='wired'?row.surface!=='reference':!surface.value||surface.value===row.surface;
    let total=0;
    for(const {title,items} of sections){
      const hits=items.filter(r=>(!q||r.name.toLowerCase().includes(q))&&
        (!scope.value||scope.value===r.scope)&&uses(r)&&
        (!state.value||r.reported===(state.value==='reported')));
      if(!hits.length)continue;
      total+=hits.length;
      const part=el('details'),reported=hits.filter(r=>r.reported).length;
      part.append(el('summary',title+' · '+t('معلنة ','Reported ')+reported+' / '+hits.length));
      // Render only expanded groups, particularly on phones.
      function expand(){
        if(!part.open||part.childElementCount>1)return;
        for(const r of hits){
          const row=el('div','','ai-plan-line'),name=el('strong',r.name),scopeText=el('span',r.scope);
          name.dir=scopeText.dir='ltr';
          row.append(name,scopeText,el('span',r.reported?states.reported:states.missing),
            el('span',surfaces[r.surface]));
          if(r.hidden)row.append(el('small',t('يستثني الإصدار المرجعي هذه العملية من الإعلان.','Excluded from discovery by the reference version.')));
          part.append(row);
        }
      }
      part.ontoggle=expand;
      if(q&&hits.length<=10){part.open=true;expand()}
      body.append(part);
    }
    summary.textContent=total?t('نتائج البحث ','Matching methods ')+total:t('لا توجد عمليات مطابقة.','No matching methods.');
  }
  root.append(filters,summary,body);draw();
}
export function catalog({root,request,tr:t,active}){
  const panel=el('details'),box=el('div','','engine-panel'),notice=el('p','','muted'),result=el('div','','engine-result');
  notice.setAttribute('role','status');
  const scan=el('button',t('فحص عمليات بوابتي','Check my gateway methods'));
  scan.type='button';
  panel.append(el('summary',t('دليل عمليات OpenClaw','OpenClaw method catalog')),box);
  box.append(el('small',t(
    'يقارن الفحص ما تعلنه بوابة الأدمن الخاصة بدليل الإصدار 2026.12.6. قد تخفي البوابة بعض العمليات. الإعلان لا يضمن التفويض أو التشغيل. يوضح عمود الاستخدام مواضع الربط في المنصة.',
    'Compare your admin gateway with the 2026.12.6 reference. Some methods are intentionally hidden. Discovery alone does not grant access or verify operation. Platform use shows where the code calls a method.')),
    scan,notice,result);
  root.append(panel);
  scan.onclick=async()=>{
    if(scan.disabled||!active())return;
    scan.disabled=true;result.replaceChildren();
    notice.textContent=t('جارٍ فحص بوابتك الخاصة…','Checking your own gateway…');
    try{
      const data=await request('/api/admin/engine/catalog',{action:'catalog'});
      if(!active()||!panel.isConnected)return;
      const rows=catalogRows(data),reported=rows.filter(r=>r.reported).length;
      notice.textContent='OpenClaw '+(data.engineVersion||'—')+' · '+new Date(data.checkedAt).toLocaleString();
      if(data.engineVersion!=='2026.12.6')result.append(el('small',t(
        'تعذّرت مطابقة الإصدار. تخص الأسماء والصلاحيات الإصدار المرجعي فقط.',
        'Version match unconfirmed. Names and scopes refer to the reference release.')));
      const totals=el('div','','ai-stats');
      for(const [label,value] of [[t('عمليات الإصدار المرجعي','Reference methods'),rows.length],
        [t('معلنة من البوابة','Reported by gateway'),reported],[t('لم تُعلن','Unreported'),rows.length-reported]]){
        const tile=el('div',label);tile.append(el('strong',String(value)));totals.append(tile);
      }
      const wired=rows.filter(r=>r.surface!=='reference');
      result.append(totals,el('small',t(
        'عمليات يستخدمها كود المنصة · '+wired.length+'، منها '+wired.filter(r=>r.reported).length+' معلنة في هذا الفحص. قد تتطلب الميزة أكثر من عملية.',
        'The platform uses '+wired.length+' methods. This gateway reported '+wired.filter(r=>r.reported).length+' of them. One feature can use multiple methods.')));
      results(result,rows,t);
    }catch(e){
      if(active()&&panel.isConnected)notice.textContent=e?.message==='workspace_busy'?
        t('المساحة مشغولة. أعد الفحص بعد انتهاء المهمة أو الجلسة الخاصة.','Workspace busy. Retry after the task or private session ends.'):
        t('تعذّر التحقق من دليل البوابة. حاول لاحقًا.','Could not verify gateway methods. Try again later.');
    }finally{scan.disabled=false}
  };
}
