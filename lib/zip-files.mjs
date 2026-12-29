import {crc32, deflateRawSync} from 'node:zlib';

// ZIP32 for a fixed set of small, server-named parts.
export function zipFiles(parts, prefix="") {
  const body=[],directory=[];
  let offset=0;
  for (const [path,source] of Object.entries(parts)) {
    if(path.length>240||!/^[\w.\[\] /-]+$/.test(path)||path.split('/').some(p=>!p||p==='.'||p==='..'))throw Error('Invalid path');
    const name=Buffer.from(path), data=Buffer.from(prefix?prefix+source:source);
    const compressed=deflateRawSync(data,{level:1});
    const local=Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20,4);
    local.writeUInt16LE(8,8);
    local.writeUInt16LE(0x21,12); // 1980-01-01
    local.writeUInt32LE(crc32(data),14);
    local.writeUInt32LE(compressed.length,18);
    local.writeUInt32LE(data.length,22);
    local.writeUInt16LE(name.length,26);
    body.push(local,name,compressed);
    const central=Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20,4);
    local.copy(central,6,4);
    central.writeUInt32LE(offset,42);
    directory.push(central,name);
    offset+=local.length+name.length+compressed.length;
  }
  const index=Buffer.concat(directory);
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(directory.length/2,8);
  end.writeUInt16LE(directory.length/2,10);
  end.writeUInt32LE(index.length,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...body,index,end]);
}
