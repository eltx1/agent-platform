/**
 * Export a sandbox-safe static site from structured content. No input is
 * interpreted as markup, CSS, JavaScript or as an arbitrary destination.
 */
const maximum = 64 * 1024;
const xml = value => value.replace(/[&<>"']/g, ch => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[ch]);
const palette = Object.freeze({
  ink: ['#0d1627','#f4f7ff','#263b62','#bad2ff'],
  citrus: ['#101e1a','#f5fff8','#234538','#aaf6cf'],
  clay: ['#291b16','#fff8ef','#59382e','#ffd5b5']
});

function plain(value, limit) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value)) {
    throw new Error('invalid site content');
  }
  return xml(value.trim());
}
function validRecord(record) {
  return record && typeof record === 'object' && !Array.isArray(record);
}

export function renderSitePage(modelOutput) {
  if (typeof modelOutput !== 'string' || Buffer.byteLength(modelOutput) > maximum) {
    throw new Error('invalid site output');
  }
  const trimmed = modelOutput.trim();
  const fence = trimmed.match(/^\x60\x60\x60(?:json)?\s*(\{[\s\S]+\})\s*\x60\x60\x60$/i);
  const source = JSON.parse(fence?.[1] ?? trimmed);
  if (!validRecord(source) || !['ar','en'].includes(source.language) ||
      !Object.hasOwn(palette, source.theme) || !Array.isArray(source.sections) ||
      source.sections.length < 1 || source.sections.length > 6) {
    throw new Error('invalid site specification');
  }
  const [bg, ink, tile, accent] = palette[source.theme];
  const lang = source.language;
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  const brand = plain(source.brand, 70);
  const title = plain(source.title, 120);
  const summary = plain(source.summary, 500);
  const button = plain(source.button, 40);
  const sections = source.sections.map(section => {
    if (!validRecord(section)) throw new Error('invalid section');
    return '<article><h2>'+plain(section.title,100)+'</h2><p>'+plain(section.body,800)+'</p></article>';
  }).join('');
  return '<!doctype html><html lang="'+lang+'" dir="'+dir+'"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'+
    '<title>'+title+'</title><style>'+
    ':root{color-scheme:dark;font:16px/1.6 system-ui,sans-serif;--bg:'+bg+';--ink:'+ink+';--tile:'+tile+';--accent:'+accent+'}'+
    '*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink)}main{max-width:76rem;margin:auto;padding:clamp(1rem,5vw,4.75rem)}'+
    'header{overflow-wrap:anywhere;font-weight:750;color:var(--accent);font-size:1.05rem;padding-block-end:2.5rem}h1{font-size:clamp(2.4rem,7vw,5.4rem);line-height:1.07;margin:0;max-width:18ch;overflow-wrap:anywhere}'+
    'main>p{max-width:62ch;font-size:clamp(1.05rem,2vw,1.35rem)}a{display:inline-block;max-width:100%;overflow-wrap:anywhere;padding:.72rem 1.28rem;border-radius:2rem;background:var(--accent);color:var(--bg);font-weight:700;text-decoration:none}'+
    'a:focus-visible{outline:3px solid white;outline-offset:5px}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:1rem;margin-block-start:clamp(2rem,8vw,6rem);scroll-margin-top:1rem}'+
    'article{background:var(--tile);border-radius:1rem;padding:1.35rem;overflow-wrap:anywhere}h2{margin:0;font-size:1.3rem}p{white-space:pre-line;overflow-wrap:anywhere}article p{margin-block-end:0}</style></head><body><main>'+
    '<header>'+brand+'</header><h1>'+title+'</h1><p>'+summary+'</p><a href="#details">'+button+'</a>'+
    '<section id="details" tabindex="-1">'+sections+'</section></main></body></html>';
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ZIP storage mode; no dependency and no user-supplied archive path.
export function siteSourceZip(html) {
  if (typeof html !== 'string' || Buffer.byteLength(html) > maximum) {
    throw new Error('site too large');
  }
  const name = Buffer.from('index.html');
  const body = Buffer.from(html);
  const crc = crc32(body);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50,0);
  local.writeUInt16LE(20,4);
  local.writeUInt16LE(0x21,12); // 1980-01-01
  local.writeUInt32LE(crc,14);
  local.writeUInt32LE(body.length,18);
  local.writeUInt32LE(body.length,22);
  local.writeUInt16LE(name.length,26);
  const center = Buffer.alloc(46);
  center.writeUInt32LE(0x02014b50,0);
  center.writeUInt16LE(20,4);
  center.writeUInt16LE(20,6);
  center.writeUInt16LE(0x21,14);
  center.writeUInt32LE(crc,16);
  center.writeUInt32LE(body.length,20);
  center.writeUInt32LE(body.length,24);
  center.writeUInt16LE(name.length,28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0);
  end.writeUInt16LE(1,8);
  end.writeUInt16LE(1,10);
  end.writeUInt32LE(center.length + name.length,12);
  end.writeUInt32LE(local.length + name.length + body.length,16);
  return Buffer.concat([local,name,body,center,name,end]);
}

export const SITE_SPECIFICATION = 'Return only JSON, no commentary. The requested site is a single informational landing page, not a functional commerce or authentication app. Follow the user’s language when specified. Format: {"language":"en or ar","theme":"ink or citrus or clay","brand":"short brand","title":"main heading","summary":"short paragraph","button":"button label for internal navigation","sections":[{"title":"short title","body":"useful paragraph"}]}. Include 1–6 sections. Do not return markup, scripts, URLs, placeholders claiming functionality, or tracking.';
