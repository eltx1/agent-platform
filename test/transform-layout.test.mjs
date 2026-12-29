import {test} from 'node:test';
import assert from 'node:assert/strict';
import {asWeb} from '../public/transform.js';

test('mixed Arabic report exports with internal contents, structured tables, code and literal references',()=>{
  const value=['# المبيعات','بداية','| Item | Value |','| --- | --- |','| Egypt | 35 |','## Notes','- First','- Second','```html','<script>alert(4)</script>','# example','```','https://example.org/?a=b&b=c'].join('\n');
  const html=asWeb(value,'<script>title</script>',true);
  assert.equal((html.match(/href="#section-/g)||[]).length,2);
  assert.match(html,/<td dir="auto">Egypt<\/td>/);
  assert.match(html,/<li dir="auto">First<\/li>/);
  assert.match(html,/&lt;script&gt;alert\(4\)&lt;\/script&gt;\n# example/);
  assert.match(html,/https:\/\/example.org\/\?a=b&amp;b=c/);
  assert.doesNotMatch(html,/<script|href="https:|<img/);
});
test('malformed markdown is kept as plain text without active content',()=>{
  const html=asWeb('| A | B |\n|bad|\n```\n<iframe src="x">\n# Not a heading','Review',false);
  assert.match(html,/\|bad\|/);
  assert.match(html,/```\n&lt;iframe/);
  assert.doesNotMatch(html,/<iframe|<nav|<table/);
});
