// Single-use child. Only the fixed, preverified voice and this file may be read.
// A virtual Emscripten file supplies UTF-8 text, never options or shell syntax.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const dir=process.argv[2];
const checked=(name,digest)=>{
  const b=readFileSync(join(dir,name));
  if(createHash('sha256').update(b).digest('hex')!==digest)throw Error('voice_integrity');
  return b;
};
const wasmBinary=checked('engine.wasm','10d24bb7e4124e983aa9cd8cd96c52c8ea4b607d81956ec70846684e2827d532');
checked('engine.mjs','406c6655a6cacf34d84fc69dc4478c81b71518809080ce2d05df1b706d76429d');
const {default:speak}=await import(pathToFileURL(join(dir,'engine.mjs')));
let input='';
process.stdin.setEncoding('utf8');
for await(const chunk of process.stdin){
  input+=chunk;
  // The public input still has a limit of 1,800 characters. Spoken numbers
  // and signs are expanded before entering this process.
  if(input.length>3600)throw Error('voice_length');
}
const source=Buffer.from(input.replace(/[\[\]\0]/g,' ')+'\n');
const result=await speak({wasmBinary,print(){},printErr(){},
  arguments:['-v','ar','-b','1','-s','150','-f','input.txt','-w','voice.wav'],
  preRun:[m=>m.FS.writeFile('input.txt',source)]});
process.stdout.write(result.FS.readFile('voice.wav'));
