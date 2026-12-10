import {DatabaseSync} from 'node:sqlite';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {execFileSync} from 'node:child_process';
import {socialVideo} from './social-video.mjs';
import {videoR2} from './video-r2.mjs';

async function run(){
  const r2=videoR2();
  if(!r2){console.info('Video processing disabled until R2 is configured');return;}
  for(const tool of ['ffprobe','ffmpeg'])execFileSync(tool,['-version'],{stdio:'ignore',timeout:5000});
  const root=dirname(dirname(fileURLToPath(import.meta.url)));
  const path=process.env.DB_PATH||resolve(root,'data/workspace.sqlite');
  const db=new DatabaseSync(path,{timeout:5000});
  db.exec('PRAGMA foreign_keys=ON');
  const videos=socialVideo(db,{directory:dirname(path),r2});
  let stopping=false,nextCleanup=0;
  const stop=()=>{stopping=true;};
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
  try{
    while(!stopping){
      if(Date.now()>=nextCleanup){
        nextCleanup=Date.now()+60000;
        await videos.collectRemote().catch(()=>console.warn('R2 video cleanup will retry'));
      }
      if(!stopping&&!await videos.processNext())await delay(2000);
    }
  }finally{videos.close();db.close();}
}
run().catch(()=>{console.error('Video worker could not start or process the queue');process.exitCode=1;});
