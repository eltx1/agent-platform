import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const docs=['README.md','mobile/README.md',...readdirSync(resolve(root,'docs')).filter(name=>name.endsWith('.md')).map(name=>'docs/'+name)];
const markdown=file=>readFileSync(file,'utf8').replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm,'');
test('project guides link to existing local files and section headings',()=>{
  const errors=[],headings=new Map();
  for(const guide of docs){
    const file=resolve(root,guide);
    for(const [,link] of markdown(file).matchAll(/\]\(([^()\s]+)\)/gu)){
      if(/^(?:https?:|mailto:)/i.test(link))continue;
      const [path,section]=link.split('#');
      const target=path?resolve(dirname(file),decodeURIComponent(path)):file;
      if(!existsSync(target)){errors.push(guide+' → '+link);continue}
      if(!section||!target.endsWith('.md'))continue;
      if(!headings.has(target)){
        const names=new Set();
        for(const [,heading] of markdown(target).matchAll(/^#{1,6} +(.+)$/gmu)){
          const slug=heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}_ -]/gu,'').replaceAll(' ','-');
          let key=slug;
          for(let i=1;names.has(key);i++)key=slug+'-'+i;
          names.add(key);
        }
        headings.set(target,names);
      }
      if(!headings.get(target).has(decodeURIComponent(section)))errors.push(guide+' → '+link);
    }
  }
  assert.deepEqual(errors,[]);
});
