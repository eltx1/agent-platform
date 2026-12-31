import {createHash} from 'node:crypto';

export const interfaceFiles=Object.freeze(['index.html','aurora.css','visual.js','app.js','center.js','ai-admin.js','lord-apps.js','app-lab.js','translate-doc.js',
  'workspace-preparation.js','private-browser.js','tools.css','agent-runs.js','agent-intent.js','studio.js','task-space.js','voice.js','voice-pcm.js','creative.css','creative.js','video-analysis.js','video-sample.js','offline-speech.js','transcription-worker.js',
  'app-connections.js','google-session.js','app-connections.css','custom-agents.js','custom-agents.css','interactive-app.js','runtime-policy.js','collaboration.js','source-watch.js','repeat-job.js','private-documents.js','creator-studio.js','business-builder.js','studio-targets.js','finance-center.js','benchmark-lab.js','quality-center.js','quality-rating.js','studio-launch.js','studio-launch.css','agent-composer.js','agent-composer.css','transform.js',
  'research-evidence.js','work-tools.js','lord.js','lord.css','skill-tools.js','studio-preview.js','engine-panel.js','agent-pairing.js']);

// A digest of the UI sources loaded into this web process, before URLs are
// rewritten with the asset version. No filesystem or network access here.
export function interfaceDigest(read){
  const hash=createHash('sha256');
  for(const name of interfaceFiles){
    const content=read(name);
    hash.update(name+'\0'+content.length+'\0').update(content);
  }
  return hash.digest('hex');
}

export function linkedHomes(homes,rev){
  if(!/^[a-f0-9]{16}$/.test(rev))return false;
  for(const locale of ['ar','en']){
    for(const mode of ['guest','member']){
      const html=homes.get(locale)?.[mode]?.toString();
      if(!html?.includes('href="/aurora.css?v='+rev+'"')||
        !html.includes('src="/visual.js?v='+rev+'"')||!html.includes('src="/app.js?v='+rev+'"'))return false;
    }
  }
  return true;
}

// Anonymous hints only. Never use client claims for authorization, billing
// or deployment verification. A restart clears both observations.
export function viewSignals(rev){
  const seen={android:false,web:false};
  return {
    observe(headers){
      if(headers['x-lord-view']!==rev)return;
      const ua=headers['user-agent'];
      if(!ua)return;
      if(/(?:^|\s)AgentPlatformAndroid\/[12](?:\s|$)/.test(ua))seen.android=true;
      else seen.web=true;
    },
    read(){return {...seen}}
  };
}
