import {randomBytes} from 'node:crypto';
import {appHTML} from '../public/interactive-app.js';

export function appPreview(res){
  const nonce=randomBytes(18).toString('base64');
  res.setHeader('Content-Security-Policy',`sandbox allow-scripts; default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`);
  res.setHeader('Permissions-Policy','camera=(),microphone=(),geolocation=(),display-capture=(),payment=()');
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
  res.end(appHTML(null,nonce));
}
