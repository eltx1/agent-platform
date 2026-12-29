import {createHash} from 'node:crypto';
import {appHTML,readApp} from '../public/interactive-app.js';
import {zipFiles} from './zip-files.mjs';
import {androidProject} from './studio-android.mjs';
import {iosProject} from './studio-ios.mjs';
import {webProject,desktopProject} from './studio-portable.mjs';

// All executable code comes from versioned templates. Package names, paths
// and identifiers are server-controlled. Never bundle the owner's records.
export function projectZip(item,target){
  if(item.category!=='app')throw Error('app');
  const spec=readApp(item.body);
  for(const page of [spec,...(spec.pages||[])])page.rows=[];
  const id='app'+createHash('sha256').update('studio-project/'+item.id).digest('hex').slice(0,24);
  const builds=new Map(Object.entries({web:webProject,android:androidProject,ios:iosProject,desktop:desktopProject}));
  const names=target==='all'?[...builds.keys()]:target==='mobile'?['android','ios']:[target];
  const html=appHTML(JSON.stringify(spec),undefined,id);
  const files={};
  for(const name of names){
    const build=builds.get(name);
    if(!build)throw Error('target');
    for(const [path,source] of Object.entries(build(spec,id,html))){
      files[(names.length>1?name+'/':'')+path]=source;
    }
  }
  return zipFiles(files);
}
