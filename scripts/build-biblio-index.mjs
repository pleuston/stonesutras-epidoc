#!/usr/bin/env node
// build-biblio-index.mjs — migrate the MODS bibliography into a citation index the
// web reading-view refs AND the print ICML resolve against. DOM-free. First pass:
// sigle + basic citation (author/year/title); the full by-genre formatters are a
// follow-on. Resolves the inscription editions' dangling <ref target="#KEY">.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const SRC = process.env.SUTRAS_DATA || `${process.env.HOME}/repos/GitHub/sutras-data`;
const BIB = join(SRC, 'biblio');
const WS = 'data/workspace';
const OUT = 'data/biblio';
mkdirSync(OUT, { recursive: true });

function* xmlFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'authority') continue;                 // MADS handled separately
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* xmlFiles(p);
    else if (e.name.endsWith('.xml')) yield p;
  }
}
const tag = (x, t) => { const m = x.match(new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)</${t}>`)); return m ? m[1].replace(/<[^>]+>/g, '').trim() : ''; };

const records = {};
let files = 0, withSigle = 0;
for (const f of xmlFiles(BIB)) {
  files++;
  const xml = readFileSync(f, 'utf8');
  for (const m of xml.matchAll(/<mods\b[^>]*\bID="([^"]+)"[^>]*>([\s\S]*?)<\/mods>/g)) {
    const id = m[1], body = m[2];
    // sigle = titleInfo[@type="reference"]/title
    const sg = body.match(/<titleInfo\b[^>]*\btype="reference"[^>]*>\s*<title>([\s\S]*?)<\/title>/);
    const sigle = sg ? sg[1].replace(/<[^>]+>/g, '').trim() : '';
    // main title = first titleInfo without type="reference"
    let title = '';
    for (const ti of body.matchAll(/<titleInfo\b([^>]*)>([\s\S]*?)<\/titleInfo>/g)) {
      if (/type="reference"/.test(ti[1])) continue;
      title = tag(ti[2], 'title'); if (title) break;
    }
    // authors = personal names (family[, given]); take role=author/editor
    const authors = [];
    for (const nm of body.matchAll(/<name\b[^>]*type="personal"[^>]*>([\s\S]*?)<\/name>/g)) {
      const fam = (nm[1].match(/<namePart\b[^>]*type="family"[^>]*>([\s\S]*?)<\/namePart>/) || [, ''])[1].replace(/<[^>]+>/g, '').trim();
      const giv = (nm[1].match(/<namePart\b[^>]*type="given"[^>]*>([\s\S]*?)<\/namePart>/) || [, ''])[1].replace(/<[^>]+>/g, '').trim();
      const plain = !fam && !giv ? tag(nm[1], 'namePart') : '';
      const nme = fam ? (giv ? `${fam}, ${giv}` : fam) : plain;
      if (nme) authors.push(nme);
    }
    const year = tag(body, 'dateIssued') || tag(body, 'dateCreated') || tag(body, 'dateOther');
    const auth = authors.length <= 2 ? authors.join(' & ') : authors[0] + ' et al.';
    const citation = [auth, year && `(${year})`, title].filter(Boolean).join(', ') + (title ? '.' : '');
    if (sigle) withSigle++;
    records[id] = { sigle: sigle || id, citation: citation || sigle || id, author: auth, year, title };
  }
}

writeFileSync(join(OUT, 'index.json'), JSON.stringify(records));
const sz = p => { const b = statSync(join(OUT, p)).size, g = gzipSync(readFileSync(join(OUT, p))).length; return `${(b / 1e3).toFixed(0)} KB / ${(g / 1e3).toFixed(0)} KB gz`; };

// resolve the inscription editions' refs against the index
const refKeys = new Set();
for (const f of readdirSync(WS).filter(f => f.endsWith('.xml')))
  for (const m of readFileSync(join(WS, f), 'utf8').matchAll(/<ref target="#([^"]+)"/g)) refKeys.add(m[1]);
const resolved = [...refKeys].filter(k => records[k]);
const dangling = [...refKeys].filter(k => !records[k]);

console.log(`MODS files scanned: ${files}  | records indexed: ${Object.keys(records).length}  | with sigle: ${withSigle}`);
console.log(`index.json: ${sz('index.json')}`);
console.log(`inscription refs: ${refKeys.size}  | RESOLVED to a sigle: ${resolved.length}  | still dangling: ${dangling.length}`);
console.log(`sample: ${resolved.slice(0, 3).map(k => k + ' → "' + records[k].sigle + '"').join('  |  ')}`);
console.log(`dangling (typos/missing biblio): ${dangling.slice(0, 8).join(', ')}`);
