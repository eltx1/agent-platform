import {samples, translations} from '../public/landing.js';

const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

// Render only the fixed landing-page placeholders, before any account data is added.
export function localizedHome(html, language) {
  const locale = language === 'ar' ? 'ar' : 'en';
  const copy = translations[locale];
  const [prompt, title, rows] = samples[locale].plan;
  const items = rows.map(line => {
    const split = line.indexOf(' · ');
    if (split < 0) return `<li>${escape(line)}</li>`;
    return `<li><strong class="demo-row-prefix">${escape(line.slice(0, split + 3))}</strong>${escape(line.slice(split + 3))}</li>`;
  }).join('');
  return html.toString()
    .replace(/<html lang="[^"]+" dir="[^"]+">/, `<html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}">`)
    .replace(/<meta name="description" content="[^"]*">/, () => `<meta name="description" content="${escape(copy.description)}">`)
    .replace(/(data-label="(\w+)" aria-label=")[^"]*/g, (_, start, key) => start + escape(copy[key]))
    .replace(/(data-copy="(\w+)"[^>]*>)[^<]*/g, (_, start, key) => start + escape(copy[key]))
    .replace(/(id="demoPrompt">)[^<]*/, (_, start) => start + escape(prompt))
    .replace(/(id="demoResultTitle">)[^<]*/, (_, start) => start + escape(title))
    .replace(/(id="demoRows">)[\s\S]*?<\/ol>/, (_, start) => start + items + '</ol>');
}
