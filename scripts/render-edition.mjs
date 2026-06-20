#!/usr/bin/env node
// render-edition.mjs — DOM-free: EpiDoc-CN edition → static reading-view HTML fragments.
// Reproduces the eXist pb-view token classes WITHOUT eXist/TEIPublisher.
// Variant <g> tokens are preserved (never normalised); apparatus + translation rendered.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const WS = 'data/workspace';
const OUT = 'data/fragments';
mkdirSync(OUT, { recursive: true });

const slice = (xml, tag, attr = '') => {
  // returns inner of first <tag ...attr...>...</tag> (non-greedy, single-level use here)
  const re = new RegExp(`<${tag}\\b[^>]*${attr}[^>]*>([\\s\\S]*?)</${tag}>`);
  const m = xml.match(re); return m ? m[1] : '';
};
const attrOf = (xml, re) => { const m = xml.match(re); return m ? m[1] : ''; };

// Tokenise the controlled edition <ab> inner (already valid, entity-escaped XML) into
// reading-view spans. Pure tag substitution — text content passes through unchanged.
function renderEdition(ab) {
  return ab
    .replace(/<lb\s+n="([^"]*)"\s*\/>/g, (_m, n) => `<span class="tei-lb">/${n}/</span>`)
    .replace(/<g\b([^>]*)>([\s\S]*?)<\/g>/g, (_m, a, t) => {
      const variant = /rend="variant"/.test(a);
      const ref = (a.match(/ref="([^"]*)"/) || [, ''])[1];
      const cls = 'tei-g' + (variant ? ' variant' : '');
      const data = ref ? ` data-ref="${ref}"` : '';
      return `<span class="${cls}"${data}>${t}</span>`;
    })
    .replace(/<supplied\b[^>]*>([\s\S]*?)<\/supplied>/g, (_m, t) => `<span class="tei-supplied">[${t}]</span>`)
    .replace(/<gap\b[^>]*\/>/g, () => `<span class="tei-gap" title="lacuna">▢</span>`)
    .replace(/<persName\b[^>]*>([\s\S]*?)<\/persName>/g, (_m, t) => `<span class="tei-persName">${t}</span>`)
    .replace(/<foreign\b[^>]*>([\s\S]*?)<\/foreign>/g, (_m, t) => `<span class="tei-foreign">${t}</span>`)
    .replace(/<unclear\b[^>]*>([\s\S]*?)<\/unclear>/g, (_m, t) => `<span class="tei-unclear">${t}</span>`)
    .trim();
}

function renderApparatus(appDiv) {
  const apps = [...appDiv.matchAll(/<app>([\s\S]*?)<\/app>/g)];
  if (!apps.length) return '';
  const rows = apps.map(([, inner]) => {
    const lem = inner.match(/<lem\b([^>]*)>([\s\S]*?)<\/lem>/);
    const rdgs = [...inner.matchAll(/<rdg\b([^>]*)>([\s\S]*?)<\/rdg>/g)];
    const wit = a => (a.match(/wit="([^"]*)"/) || [, ''])[1];
    const lemTxt = lem ? lem[2] : '';
    const lemWit = lem ? wit(lem[1]) : '';
    const variants = rdgs.map(([, a, t]) => `<span class="app-rdg">${t} <span class="app-wit">(${wit(a)})</span></span>`).join(' · ');
    return `<li><span class="app-lem">${lemTxt}</span> <span class="app-wit">(${lemWit})</span> ] ${variants}</li>`;
  }).join('\n');
  return `<section class="apparatus"><h3>Apparatus criticus</h3><ul>${rows}</ul></section>`;
}

function renderOne(file) {
  const xml = readFileSync(join(WS, file), 'utf8');
  const id = file.replace(/\.xml$/, '');
  const zhTitle = attrOf(xml, /<title xml:lang="zh">([\s\S]*?)<\/title>/);
  const enTitle = attrOf(xml, /<title xml:lang="en">([\s\S]*?)<\/title>/);
  const editionInner = slice(slice(xml, 'div', 'type="edition"'), 'ab');
  const apparatusDiv = slice(xml, 'div', 'type="apparatus"');
  const translationDiv = slice(xml, 'div', 'type="translation"');
  const transParas = [...translationDiv.matchAll(/<p>([\s\S]*?)<\/p>/g)].map(m => `<p>${m[1]}</p>`).join('\n');

  const zh = `<article class="reading-view" lang="lzh" data-id="${id}">
  <h1 class="tei-title" lang="zh">${zhTitle}</h1>
  ${enTitle ? `<h2 class="tei-title-en" lang="en">${enTitle}</h2>` : ''}
  <div class="tei-edition" style="--sino-writing-mode: vertical-rl">${renderEdition(editionInner)}</div>
  ${renderApparatus(apparatusDiv)}
</article>`;
  writeFileSync(join(OUT, `${id}.zh.html`), zh + '\n');

  if (transParas) {
    writeFileSync(join(OUT, `${id}.en.html`),
      `<article class="reading-view translation" lang="en" data-id="${id}">
  <h1 class="tei-title-en">${enTitle || zhTitle}</h1>
  <div class="tei-translation">${transParas}</div>
</article>\n`);
  }
  const ng = (renderEdition(editionInner).match(/tei-g/g) || []).length;
  const nv = (renderEdition(editionInner).match(/tei-g variant/g) || []).length;
  return { id, glyphs: ng, variants: nv, hasApp: !!apparatusDiv.trim(), hasTrans: !!transParas };
}

const only = process.argv[2];
const files = (only ? [only] : readdirSync(WS).filter(f => f.endsWith('.xml'))).sort();
for (const f of files) {
  const r = renderOne(f);
  console.log(`${r.id.padEnd(10)} glyphs=${r.glyphs} variants=${r.variants} apparatus=${r.hasApp} translation=${r.hasTrans}`);
}
