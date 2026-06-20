#!/usr/bin/env node
// build-authority-index.mjs — minimal MADS authority name-index (the modern scholars
// who are the bibliography's authors). DOM-free. Gives canonical name forms (en/zh +
// variants) so citation author-formatting can resolve <name href="#id">. Full persons
// register + inscription persName cross-linking is deferred.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join, basename } from 'node:path';

const SRC = process.env.SUTRAS_DATA || `${process.env.HOME}/repos/GitHub/sutras-data`;
const AUTH = join(SRC, 'biblio/authority');
const BIB = join(SRC, 'biblio');
const OUT = 'data/authority';
mkdirSync(OUT, { recursive: true });
const HAN = /[㐀-鿿]/;

function nameOf(block) {
  const fam = (block.match(/<namePart\b[^>]*type="family"[^>]*>([\s\S]*?)<\/namePart>/) || [, ''])[1].replace(/<[^>]+>/g, '').trim();
  const giv = (block.match(/<namePart\b[^>]*type="given"[^>]*>([\s\S]*?)<\/namePart>/) || [, ''])[1].replace(/<[^>]+>/g, '').trim();
  if (fam || giv) return fam && giv ? `${fam}, ${giv}` : (fam || giv);
  const plain = [...block.matchAll(/<namePart\b[^>]*>([\s\S]*?)<\/namePart>/g)].map(m => m[1].replace(/<[^>]+>/g, '').trim()).filter(Boolean);
  return plain.join(' ');
}

const index = {};
for (const f of readdirSync(AUTH).filter(f => f.endsWith('.xml'))) {
  const xml = readFileSync(join(AUTH, f), 'utf8');
  const id = (xml.match(/<mads\b[^>]*\bID="([^"]+)"/) || [, basename(f, '.xml')])[1];
  let en = '', zh = '', type = '';
  for (const a of xml.matchAll(/<authority\b([^>]*)>([\s\S]*?)<\/authority>/g)) {
    const nm = a[2].match(/<name\b([^>]*)>([\s\S]*?)<\/name>/);
    if (!nm) continue;
    if (!type) type = (nm[1].match(/type="([^"]+)"/) || [, ''])[1];
    const display = nameOf(nm[2]);
    if (!display) continue;
    if (HAN.test(display)) { if (!zh) zh = display; } else if (!en) en = display;
  }
  const variants = [...xml.matchAll(/<variant\b[^>]*>([\s\S]*?)<\/variant>/g)]
    .map(v => { const nm = v[1].match(/<name\b[^>]*>([\s\S]*?)<\/name>/); return nm ? nameOf(nm[1]) : ''; }).filter(Boolean);
  index[id] = { en, zh, type: type || 'personal', ...(variants.length ? { variants } : {}) };
}

// resolve the biblio <name href="#id"> links against the authority index
const linked = new Set();
function* bibFiles(d) {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    if (e.name === 'authority') continue;
    const p = join(d, e.name);
    if (e.isDirectory()) yield* bibFiles(p); else if (e.name.endsWith('.xml')) yield p;
  }
}
for (const f of bibFiles(BIB))
  for (const m of readFileSync(f, 'utf8').matchAll(/<name\b[^>]*\bhref="#?([^"]+)"/g)) linked.add(m[1]);
const resolved = [...linked].filter(k => index[k]);

writeFileSync(join(OUT, 'index.json'), JSON.stringify(index));
const types = {};
for (const v of Object.values(index)) types[v.type] = (types[v.type] || 0) + 1;
console.log(`MADS authorities indexed: ${Object.keys(index).length}  | with EN name: ${Object.values(index).filter(v => v.en).length}  | with ZH name: ${Object.values(index).filter(v => v.zh).length}`);
console.log('by type:', types);
console.log(`biblio author/name links: ${linked.size}  | RESOLVED to an authority: ${resolved.length}  | unresolved: ${linked.size - resolved.length}`);
console.log('sample:', resolved.slice(0, 3).map(k => `${k} → ${index[k].en || index[k].zh}`).join('  |  '));
