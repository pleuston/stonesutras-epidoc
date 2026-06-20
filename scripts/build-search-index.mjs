#!/usr/bin/env node
// build-search-index.mjs — the static site's search data layer over the corpus editions.
// Two committed JSON artifacts: a small metadata index (browse/typeahead) + a 2-gram
// carved-text postings index (substring FTS, no Lucene). DOM-free.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const WS = 'data/workspace';
const OUT = 'data/search';
mkdirSync(OUT, { recursive: true });
const pick = (x, re) => { const m = x.match(re); return m ? m[1].trim() : ''; };
const CJK = /[㐀-鿿豈-﫿]/;

const files = readdirSync(WS).filter(f => f.endsWith('.xml')).sort();
const meta = [];
const post = new Map();   // 2-gram → Set(docIdx)

files.forEach((f, i) => {
  const xml = readFileSync(join(WS, f), 'utf8');
  const id = f.replace(/\.xml$/, '');
  meta.push({
    id,
    zh: pick(xml, /<title xml:lang="zh">([\s\S]*?)<\/title>/),
    en: pick(xml, /<title xml:lang="en">([\s\S]*?)<\/title>/),
    site: pick(xml, /<origPlace corresp="([^"]+)"/),
    when: pick(xml, /<origDate[^>]*\bwhen="([^"]+)"/) || pick(xml, /<origDate[^>]*\bnotBefore="([^"]+)"/),
    period: (pick(xml, /<origDate[^>]*\bperiod="sino:dynasty:([^"]+)"/)),
    genre: pick(xml, /msContents class="sino:typeins:([^"]+)"/),
    jinshi: pick(xml, /<idno type="jinshi">([^<]+)<\/idno>/),
  });
  // carved text = edition div text, CJK only (variants kept, supplied/gap stripped)
  const ed = pick(xml, /<div type="edition"[^>]*>([\s\S]*?)<\/div>/)
    .replace(/<supplied\b[^>]*>[\s\S]*?<\/supplied>/g, '').replace(/<gap\b[^>]*\/>/g, '');
  const s = [...ed.replace(/<[^>]+>/g, '')].filter(c => CJK.test(c)).join('');
  for (let j = 0; j < s.length - 1; j++) {
    const g = s[j] + s[j + 1];
    if (!post.has(g)) post.set(g, new Set());
    post.get(g).add(i);
  }
});

const ft = { docs: meta.map(m => m.id), grams: Object.fromEntries([...post].map(([g, s]) => [g, [...s].sort((a, b) => a - b)])) };
writeFileSync(join(OUT, 'meta.json'), JSON.stringify(meta));
writeFileSync(join(OUT, 'fulltext.json'), JSON.stringify(ft));

const sz = p => { const b = statSync(join(OUT, p)).size, g = gzipSync(readFileSync(join(OUT, p))).length; return `${(b / 1e3).toFixed(0)} KB raw / ${(g / 1e3).toFixed(0)} KB gz`; };
console.log(`meta.json:     ${meta.length} records — ${sz('meta.json')}`);
console.log(`fulltext.json: ${Object.keys(ft.grams).length} 2-grams over ${meta.length} editions — ${sz('fulltext.json')}`);
console.log(`distinct sites: ${new Set(meta.map(m => m.site)).size}  | dated: ${meta.filter(m => m.when).length}  | with genre: ${meta.filter(m => m.genre).length}`);
