#!/usr/bin/env node
// build-articles.mjs — migrate the Publication/ essays + research articles + front
// matter into data/articles/ (TEI prose kept) + an index + bilingual HTML fragments
// (web "Research" section) + the real volume→article map from Publication/volumes.xml.
// DOM-free. The articles are the front-matter/essay layer of the printed volumes.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync } from 'node:fs';
import { join, basename } from 'node:path';

const SRC = process.env.SUTRAS_DATA || `${process.env.HOME}/repos/GitHub/sutras-data`;
const PUB = join(SRC, 'Publication');
const OUT = 'data/articles';
const FRAG = join(OUT, 'fragments');
mkdirSync(FRAG, { recursive: true });

// volumes.xml carries pre-migration article ids that drifted from the migrated
// edition ids (e.g. the per-site Wofoyuan sections were split out, prefaces renamed).
// Reconcile them here so volumes.json resolves AND stays regenerable (no hand-editing
// of the build output). Each value is verified to exist in the migrated index.
const VOLUME_ID_ALIASES = {
  IntroLL: 'IntroductionLL',
  BiFei_shisong: 'BiFei',
  Zhengyan_Huangshiyai: 'Zhengyan',
  ZhouYing_Taishandaxuekao: 'Zhouying',
  Site_WFY_Section_G: 'Section_G',
  Site_WFY_Section_AandB: 'Section_AandB_LL',
  Site_WFY_Section_C: 'Section_C_LL',
  Chen_Foxinghaizang: 'Chen_Foxing_haizang',
  Overbey_Perfection_of_Wisdom: 'Overbey_Perfection_as_taught_in_sutras',
  Tsai_Jubilant_Corona: 'Sassmann_Tsai_ushinishavijaya', // "Jubilant Corona" = uṣṇīṣa·vijaya
  Site_WFY_Section_E_F: 'Section_E_F',
  Site_WFY_Section_H: 'Section_H',
  Intro_Sichuan7: 'Sichuan7_intro'
};

const txt = (x, t) => { const m = x.match(new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)</${t}>`)); return m ? m[1].replace(/<[^>]+>/g, '').trim() : ''; };
const esc = s => s.replace(/&(?!amp;|lt;|gt;|#)/g, '&amp;');

function* xmlFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* xmlFiles(p);
    else if (e.name.endsWith('.xml') && e.name !== 'volumes.xml') yield p;
  }
}
const typeOf = id =>
  id.startsWith('Site_') ? 'site-intro' :
  /^Preface/.test(id) ? 'preface' : /^Intro/.test(id) ? 'intro' :
  /^impressum/i.test(id) ? 'impressum' : /^Conventions/.test(id) ? 'conventions' :
  /teaser/i.test(id) ? 'teaser' : 'article';

// Some Publication/ files are unfilled templates, test/symposium scraps, dated
// backups, or 2018 website-listing snapshots — they migrate with a token heading
// but are not real essays. Detect them so the web Research index never lists
// placeholder junk. Signals: a scaffold id (…template, GA_LL_*, *List_2018,
// Sitestocome*) or a placeholder title (the literal "XY" template slot, an
// HTML-comment "-->" artifact, or an empty title — verified: 0 real prose records
// have an empty title). The check is self-correcting: once an editor fills in the
// "XY" placeholder or real prose, the record publishes automatically.
const SCAFFOLD_ID = /template|^GA_LL_|^Sitestocome|List_2018$/i;
const isScaffold = (id, title) =>
  SCAFFOLD_ID.test(id) || /\bXY\b/.test(title) || /^\s*-->/.test(title) || !title.trim();

// Superseded drafts: source filenames suffixed `_old`/`_OLD` (the underscore anchor
// spares legitimate ids like `Radich_GoldenLight`) or a dated `…backup<DDMMYYYY>` are
// earlier versions of an essay. Some have a live canonical sibling (Hidden/Hidden_old,
// MR_HeartSutra/MR_HeartSutra_old); others were renamed or merged during migration (the
// WFY `Section_*` drafts → the LL-suffixed/merged finals; the `_Old` colophon doc →
// ColophonStory). The file is KEPT in the repo (provenance, direct links still resolve)
// but excluded from the live Research listing so readers aren't shown duplicate, non-
// authoritative essays. Editorial call — delete this rule to surface them again.
const SUPERSEDED_ID = /(?:_old|backup\d)/i;

// Sanitise migrated source before it ships in the public payload. The corpus carries a
// few stray secrets / contact PII left over from the editorial workflow that must not
// leak: one <TEI> schemaLocation with inline HTTP-basic credentials (user:pass@host) and
// two contact emails buried in XML comments. We strip both. Applied at build time (not by
// hand-editing data/articles/, which a rebuild would clobber) so the byte-identical-
// rebuild CI gate still holds and the payload is clean regardless of corpus hygiene.
const CRED_RE = /(:\/\/)[^/@"\s]+:[^/@"\s]+@/g;                       // user:pass@ in any URL
// local part must NOT start with '-', else against `<!--foo@bar` the match greedily
// eats the comment opener's `--`, producing an invalid `<![email removed]` start tag.
const EMAIL_RE = /[A-Za-z0-9._%+][A-Za-z0-9._%+-]*@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;  // contact emails
const sanitise = (xml) => xml.replace(CRED_RE, '$1').replace(EMAIL_RE, '[email removed]');

// render one <div xml:lang="L"> prose body → HTML (head→h2/h3, p→p, in document order)
function renderDiv(divInner) {
  const out = [];
  for (const m of divInner.matchAll(/<head\b([^>]*)>([\s\S]*?)<\/head>|<p\b[^>]*>([\s\S]*?)<\/p>/g)) {
    if (m[3] !== undefined) { const t = m[3].replace(/<[^>]+>/g, '').trim(); if (t) out.push(`<p>${esc(t)}</p>`); }
    else { const a = m[1] || '', t = m[2].replace(/<[^>]+>/g, '').trim(); if (!t) continue;
      const tag = /type="subtitle"/.test(a) ? 'h3' : /type="author"/.test(a) ? 'p class="article-author"' : 'h2';
      out.push(`<${tag}>${esc(t)}</${tag.split(' ')[0]}>`); }
  }
  return out.join('\n');
}

const index = [];
let bilingual = 0;
for (const f of xmlFiles(PUB)) {
  const raw = readFileSync(f, 'utf8');
  const xml = sanitise(raw);
  if (!/<TEI\b/.test(xml)) continue;
  const id = (xml.match(/<TEI\b[^>]*xml:id="([^"]+)"/) || [, basename(f, '.xml')])[1];
  // title: titleStmt/title (nonempty), else first body <head>
  let title = txt((xml.match(/<titleStmt>([\s\S]*?)<\/titleStmt>/) || [, ''])[1], 'title');
  const body = (xml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/) || [, ''])[1];
  if (!title) title = txt(body, 'head');
  const ser = xml.match(/<seriesStmt>([\s\S]*?)<\/seriesStmt>/);
  const volume = ser ? (ser[1].match(/<title\b[^>]*\bn="([^"]+)"/) || [, ''])[1] : '';
  const chapter = ser ? (ser[1].match(/<biblScope\b[^>]*\bn="([^"]+)"/) || [, ''])[1] : '';
  const divs = [...body.matchAll(/<div\b[^>]*xml:lang="([^"]+)"[^>]*>([\s\S]*?)<\/div>/g)];
  const langs = [...new Set(divs.map(d => d[1]))];
  if (langs.includes('zh') && langs.includes('en')) bilingual++;
  // render fragments per lang; track whether any renderable prose was produced
  let hasText = false;
  for (const [, lang, inner] of divs) {
    const html = renderDiv(inner);
    if (html) { writeFileSync(join(FRAG, `${id}.${lang}.html`),
      `<article class="essay" lang="${lang}" data-id="${id}">\n${html}\n</article>\n`); hasText = true; }
  }
  // verbatim copy keeps clean files byte-exact; only the sanitised (dirty) ones are rewritten
  if (xml !== raw) writeFileSync(join(OUT, `${id}.xml`), xml);
  else copyFileSync(f, join(OUT, `${id}.xml`));
  // publish=false ⇒ no rendered prose (hasText), a scaffold/placeholder stub, OR a
  // superseded `_old`/backup draft; the web Research index filters on publish so it
  // never lists a dead, junk, or duplicate-draft link.
  const publish = hasText && !isScaffold(id, title) && !SUPERSEDED_ID.test(id);
  index.push({ id, type: typeOf(id), title, volume, chapter, langs, hasText, publish });
}

// real volume → ordered article ids
const vxml = readFileSync(join(PUB, 'volumes.xml'), 'utf8');
const volumes = {};
for (const v of vxml.matchAll(/<volume\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/volume>/g))
  volumes[v[1]] = [...v[2].matchAll(/<article\b[^>]*\bid="([^"]+)"/g)]
    .map(m => VOLUME_ID_ALIASES[m[1]] || m[1]);

writeFileSync(join(OUT, 'index.json'), JSON.stringify(index));
writeFileSync(join(OUT, 'volumes.json'), JSON.stringify(volumes, null, 2));

const ids = new Set(index.map(a => a.id));
const refd = [...new Set(Object.values(volumes).flat())];
const byType = {};
for (const a of index) byType[a.type] = (byType[a.type] || 0) + 1;
console.log(`articles migrated: ${index.length}  | bilingual: ${bilingual}  | with prose (hasText): ${index.filter(a => a.hasText).length}  | publishable: ${index.filter(a => a.publish).length}  | with volume placement: ${index.filter(a => a.volume).length}`);
console.log('by type:', byType);
console.log(`volumes.xml: ${Object.keys(volumes).length} volumes, ${refd.length} article refs`);
console.log(`  refs resolving to a migrated article: ${refd.filter(r => ids.has(r)).length}/${refd.length}`);
console.log(`  unresolved: ${refd.filter(r => !ids.has(r)).slice(0, 8).join(', ') || '(none)'}`);
console.log(`fragments: ${readdirSync(FRAG).length}`);
