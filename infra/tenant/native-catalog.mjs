// Wire index v1, generated from openclaw/openclaw v2026.12.6 (d2bdde99)
// src/gateway/methods/core-descriptors{,.appended}.ts. Keep the mirrored
// public/engine-catalog.js index aligned. Change version on any reordering.
export function validCatalog(job){
  return !!job&&typeof job==='object'&&!Array.isArray(job)&&Object.keys(job).length===2&&
    Object.hasOwn(job,'workspaceId')&&Object.hasOwn(job,'action')&&job.action==='catalog'&&
    typeof job.workspaceId==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.workspaceId);
}

export function cleanCatalog(data){
  const {version,engineVersion,checkedAt,reported}=data||{};
  if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==4||
     !['version','engineVersion','checkedAt','reported'].every(k=>Object.hasOwn(data,k))||
     version!==1||!Number.isSafeInteger(checkedAt)||checkedAt<=0||checkedAt>8640000000000000||
     !(engineVersion===null||typeof engineVersion==='string'&&/^\d{4}\.\d{1,2}\.\d{1,2}(?:-\d{1,5})?$/.test(engineVersion))||
     typeof reported!=='string'||!/^[a-f0-9]{145}[0-7]$/.test(reported))throw Error('Unverified gateway catalog');
  return {version,engineVersion,checkedAt,reported};
}

// This function is serialized inside the authenticated tenant. It never
// calls a method. Only bits for reviewed names can leave the container.
// Each row is a family followed by suffixes. "-" is the bare family name.
export async function catalog(job,hello){
  const methods=hello?.features?.methods;
  if(job?.action!=='catalog'||typeof job.workspaceId!=='string'||
     !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.workspaceId)||Object.keys(job).length!==2||
     !Array.isArray(methods)||methods.length>8192||methods.some(x=>typeof x!=='string'||!x||x.length>512))
    throw Error('Unverified gateway catalog');
  const names=`agent - identity.get wait
agents avatar.generate create delete files.get files.list files.set list update workspace.get workspace.list
approval get history resolve
artifacts download get list
assistant media.get
attach grant revoke
audit activity.list list run.inspect
backup recordOutcome status
board action data.read event get prompt.authorize update widget.appView widget.grant widget.put
canvas document.preview document.view
catalog browse searchKeywords
channels logout pairing.approve pairing.dismiss pairing.list start status stop
chat abort history inject message.get metadata pendingInputs.dismiss pendingInputs.own predict send startup steerNow toolTitles
commands list
computer invoke status
config apply get openFile patch schema schema.lookup set
connect -
controlUi githubDetail githubPreview linkPreview sessionPreview sessionPullRequests.checks sessionPullRequests.subscribe
conversations list send turn turn.cancel
cron acknowledgeFailure add bind get history list remove run runs scratch.get scratch.set status update
debugProxy capture
desktop launch observe release
device pair.approve pair.code pair.list pair.reject pair.remove pair.rename pair.setupCode pair.setupStatus scopes.requestUpgrade scopes.waitUpgrade token.revoke token.rotate
diagnostics capabilities cpuProfile heapProfile heapSnapshot lanes stability
doctor memory.backfillDreamDiary memory.dedupeDreamDiary memory.dreamDiary memory.repairDreamingArtifacts memory.resetDreamDiary memory.resetGroundedShortTerm memory.status
environments adoptSuggestedProfile create destroy list prepare session.create session.destroy session.exec session.status status
exec approval.get approval.grants.list approval.grants.revoke approval.list approval.request approval.resolve approval.waitDecision approvals.get approvals.native.commit approvals.node.get approvals.node.set approvals.set
factory githubPublication.redeem
fs listDir
gateway identity.get restart.preflight restart.request stop.request suspend.handoff suspend.prepare suspend.resume suspend.status
health -
hooks status
last-heartbeat -
logs tail
mcp app.callTool app.discover app.formResource app.launch app.listResourceTemplates app.listResources app.listTools app.mention app.modelContext app.onboard app.openFile app.readResource app.removeModelContext app.settings app.subscribeResource app.unsubscribeResource app.updateModelContext app.view app.writeResource authLogin authLogout authStatus events.list
memory get search search.owner status
mentions dismiss list
message action
migrations memory.apply memory.plan
models authLogin authLogout authOrderSet authProfileRename authRefresh authSetApiKey authStatus list probe
nativeHook invoke
node describe event invoke invoke.progress invoke.result list pair.approve pair.list pair.reject pair.remove pending.ack pending.drain pending.enqueue pending.pull pluginSurface.refresh pluginTools.update rename runnerInventory.update skills.update
openclaw approval.list changes.list chat chat.history setup.activate setup.activate.start setup.auth.start setup.auto setup.detect setup.options setup.prepare.start setup.runtime.start setup.verify
openclawId account authority people status
plugin approval.list approval.request approval.resolve approval.waitDecision surface.refresh
plugins catalog.browse catalog.categories catalog.get controlUi.list controlUi.reload controlUi.report controlUi.status credentials.inspect inspect install list refresh reload search sessionAction setEnabled skills.read uiDescriptors uninstall
poll -
portal close list open session.close session.list session.open
presence activity query
progressCard get put refresh
projects add checkoutOptions list moveSession moveSessionOptions register remove rename searchRemote
push test web.preferences.get web.preferences.set web.subscribe web.test web.unsubscribe web.vapidPublicKey
question get list request resolve waitAnswer
secrets reload resolve store.allowedHosts store.delete store.import store.list store.set
send -
session discussion.info discussion.open members.add members.list members.listEvidence members.remove members.setAccess publicShare.set reactions.list reactions.set suggestions.add suggestions.list suggestions.resolve typing visibility.set
sessions abort activitySummary.ensure assignOwner branches.list branches.switch catalog.archive catalog.continue catalog.import catalog.list catalog.read catalog.resolve catalog.route catalog.startTerminal cleanup compact companion.ask companion.reset companion.state create delete describe diff dispatch files.assets files.download files.get files.list files.preview files.preview.release files.reveal files.set files.stat fork get github.action github.confirm github.options github.publish github.readiness github.status goal.clear goal.update groups.create groups.defaults groups.delete groups.list groups.put groups.rename groups.update list messages.subscribe messages.unsubscribe move observer.visibility patch patchMany pluginPatch preview processes.list processes.stop providerReview.continue reclaim reset resolve rewind search send setInvolvement steer steerActive steerTarget storage.run storage.status subscribe title.prepare usage usage.logs usage.timeseries viewers.set
set-heartbeats -
skills bins categories curator.pin curator.restore curator.status curator.unpin detail files.get install library.activate library.import library.list library.mutate library.read library.save library.upload proposals.apply proposals.create proposals.evaluate proposals.events.list proposals.historyScan proposals.historyStatus proposals.inspect proposals.list proposals.quarantine proposals.reject proposals.requestRevision proposals.revise proposals.update search securityVerdicts skillCard status update upload.begin upload.chunk upload.commit
status -
storage locations.list locations.probe
system info
system-event -
system-presence -
talk catalog client.close client.create client.say client.steer client.toolCall client.transcript config mode session.acknowledgeMark session.appendAudio session.cancelOutput session.close session.create session.steer session.submitToolResult speak voice.complete voice.get voice.set
taskSuggestions accept create dismiss list
templates add.apply add.plan add.status catalog.detail catalog.preview catalog.search drafts.create drafts.publish drafts.read drafts.review drafts.save drafts.signIn
terminal attach close input list open resize upload
themes get import list set
toolUsage import reset status
tools catalog effective github.authorize.cancel github.authorize.poll github.authorize.start github.configure github.read github.search github.status invoke
transcripts export get list status summarize
tts convert disable enable personas providers setPersona setProvider speak status
ui command command.result
update handoffSentinel hold recovery.cleanup report run runs.get runs.list status
usage cost status
users authConnect.answer authConnect.cancel authConnect.catalog authConnect.start authConnect.status background.get background.remove background.upload channelIdentity github.authorize.cancel github.authorize.poll github.authorize.start github.disconnect github.status linkAuthProfile linkChannelIdentity linkEmail list listAuthLinks listChannelIdentities listModelAccounts mentionable merge personalFile.get personalFile.set prefs.get prefs.set selectModelAccount self setAvatar setDisplayName setRole unlinkAuthProfile unlinkChannelIdentity
voicewake get routing.get set
wake -
web login.start login.wait
webSearch status test
wizard cancel next start status
worker desktop.launch desktop.observe
worktrees branches create gc list recoverFile recoverRemoval remove restore retireSnapshot sessionOwners`;
  const advertised=new Set(methods),bits=new Uint8Array(146);
  let index=0;
  for(const line of names.split('\n')){
    const [family,...suffixes]=line.split(' ');
    for(const suffix of suffixes){
      if(advertised.has(suffix==='-'?family:family+'.'+suffix))bits[index>>2]|=1<<(index%4);
      index++;
    }
  }
  if(index!==583)throw Error('Gateway index mismatch');
  const v=hello.server?.version;
  const engineVersion=typeof v==='string'&&/^\d{4}\.\d{1,2}\.\d{1,2}(?:-\d{1,5})?$/.test(v)?v:null;
  return {version:1,engineVersion,checkedAt:Date.now(),reported:Array.from(bits,n=>n.toString(16)).join('')};
}
