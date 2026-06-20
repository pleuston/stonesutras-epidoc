#!/usr/bin/env node
// build-volume-icml.mjs — walk a volume TOC × a selection profile → the ICML story set
// InDesign assembles. Generalises stonepub's pub:main($sites,$inscriptions) filter to
// every level. Two passes: (1) order + DETERMINISTIC figure/footnote numbering over the
// FILTERED stream (no gaps) + collect the included references; (2) emit stories.
//
// Migrated content is wired in here: front-matter nodes pull their real bilingual prose
// from data/articles/ (the migrated essays/site-intros), per-entry references and the
// recomputed back-matter bibliography resolve raw <ref> keys → real sigles + citations
// from data/biblio/index.json. Idempotent: same TOC + selection ⇒ byte-identical output.
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { editionToStory, articleToStory, frontmatterStory, tocStory, bibliographyStory, getRefs, COMPONENTS } from './tei2icml.mjs';

const [volume, selName] = process.argv.slice(2);
if (!volume || !selName) { console.error('usage: build-volume-icml.mjs <volume> <selection>'); process.exit(2); }

const toc = JSON.parse(readFileSync(`data/volumes/${volume}.json`, 'utf8'));
const sel = JSON.parse(readFileSync(`data/selections/${volume}-${selName}.json`, 'utf8'));
const WS = 'data/workspace';
const ARTICLES = 'data/articles';
const biblio = existsSync('data/biblio/index.json') ? JSON.parse(readFileSync('data/biblio/index.json', 'utf8')) : {};
const langs = toc.lang === 'bilingual' ? ['zh', 'en'] : [toc.lang || 'en'];
const OUT = `data/print/${volume}/${selName}`;
const STORIES = join(OUT, 'stories');
rmSync(OUT, { recursive: true, force: true });
mkdirSync(STORIES, { recursive: true });

const editionPath = id => { const f = join(WS, `${id}.xml`); return existsSync(f) ? f : null; };

// component set for one inscription = defaults minus any global "scope:all" exclusions
// (and per-inscription overrides). Sorted to keep deterministic.
function componentsFor(id) {
  const set = new Set(sel.defaults.components);
  for (const o of sel.overrides || []) {
    const m = o.match || {};
    const hits = (m.scope === 'all' || m.inscription === id);
    if (hits && m.component) { if (o.include === false) set.delete(m.component); else set.add(m.component); }
  }
  return new Set(COMPONENTS.filter(c => set.has(c)));   // canonical order
}

// ---- pass 1: flatten TOC → ordered renderable items (filtered) ----
const items = [];
(function walk(nodes) {
  for (const n of nodes) {
    if (n.type === 'front-matter-article') { if (sel.sections.frontMatter) items.push({ kind: 'frontmatter', node: n }); }
    else if (n.type === 'bibliography') { if (sel.sections.bibliography) items.push({ kind: 'bibliography', node: n }); }
    else if (n.type === 'inscription') { if (sel.sections.catalogue) items.push({ kind: 'inscription', id: n.id, node: n }); }
    else if (n.type === 'group') {
      if (sel.sections.catalogue && editionPath(n.id)) items.push({ kind: 'inscription', id: n.id, node: n, overview: true });
      if (n.children) walk(n.children);
    } else if (n.children) walk(n.children);
  }
})(toc.nodes);

// assign deterministic figure numbers, 1-based catalogue position, and collect references —
// numbering AFTER filtering ⇒ no gaps; biblio collected here ⇒ complete regardless of node order.
let figNo = 0, catPos = 0;
const figures = [];
const tocEntries = [];
const biblioKeys = new Map();          // key → sigle  (recomputed from INCLUDED refs only; orphans impossible)
for (const it of items) {
  if (it.kind !== 'inscription') continue;
  const f = editionPath(it.id);
  if (!f) continue;
  it.xml = readFileSync(f, 'utf8');
  it.components = componentsFor(it.id);
  catPos += 1; it.pos = catPos;
  tocEntries.push({ name: it.node.nameZh || it.id, pos: catPos });
  if (it.components.has('figure')) {
    figNo += 1; it.figNo = figNo;
    figures.push({ figNo, insc: it.id, asset: `${it.id}-stone.tif`, caption: `${it.id.replace(/_/g, ' ')} — stone` });
  }
  if (it.components.has('references')) for (const r of getRefs(it.xml)) if (!biblioKeys.has(r.key)) biblioKeys.set(r.key, biblio[r.key] ? biblio[r.key].sigle : r.key);
}

// ---- pass 2: emit stories (TOC order) + manifests ----
const bookOrder = [];
let seq = 0;
const writeStory = (slug, icml, meta) => {
  const name = `${String(++seq).padStart(2, '0')}-${slug}`;
  writeFileSync(join(STORIES, `${name}.icml`), icml);
  bookOrder.push({ story: `stories/${name}.icml`, ...meta });
};

// front-matter articles — real migrated prose, in TOC order (heading-only fallback if unmigrated)
let articlesResolved = 0;
for (const it of items) {
  if (it.kind !== 'frontmatter') continue;
  const n = it.node;
  const prose = articleToStory(n.id, { articlesDir: ARTICLES, langs });
  if (prose) articlesResolved += 1;
  writeStory(`frontmatter-${n.id}`, prose || frontmatterStory(n),
    { master: 'front-matter', section: 'frontMatter', article: n.id, resolved: prose != null });
}

// generated table of contents
if (sel.sections.toc) writeStory('toc', tocStory(tocEntries, { title: 'Contents 目次' }), { master: 'front-matter', section: 'toc', entries: tocEntries.length });

// catalogue — one story per included inscription, only its selected components
for (const it of items) {
  if (it.kind !== 'inscription' || !it.xml) continue;
  const icml = editionToStory(it.xml, { components: it.components, figNo: it.figNo, biblio });
  writeStory(it.id, icml, { master: 'A-Catalog-Entry', section: 'catalogue', insc: it.id, components: [...it.components] });
}

// recomputed back-matter bibliography (only the included refs; real sigle + full citation,
// sorted by sigle). Sort by Unicode code point (NFC, soft-hyphens dropped from the key only)
// — NOT localeCompare, whose order depends on the bundled ICU version, so byte-identity holds
// cross-machine (the CI idempotency gate runs on a different box than the author).
if (sel.sections.bibliography && biblioKeys.size) {
  const sortKey = s => s.normalize('NFC').replace(/\u00AD/g, '');
  const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const entries = [...biblioKeys.entries()]
    .map(([key, sigle]) => ({ key, sigle, citation: biblio[key] ? biblio[key].citation : '' }))
    .sort((a, b) => cmp(sortKey(a.sigle), sortKey(b.sigle)) || cmp(a.key, b.key));
  writeStory('bibliography', bibliographyStory(entries, { title: 'Bibliography 參考文獻' }),
    { master: 'C-Bibliography', section: 'bibliography', entries: entries.length });
}

writeFileSync(join(OUT, 'figures.manifest.json'), JSON.stringify(figures, null, 2));
writeFileSync(join(OUT, 'book-order.manifest.json'), JSON.stringify({ volume, selection: selName, stories: bookOrder }, null, 2));

const unresolvedRefs = [...biblioKeys].filter(([k]) => !biblio[k]).map(([k]) => k);
console.log(`volume=${volume} selection=${selName}`);
console.log(`  stories: ${bookOrder.length}  | front-matter: ${items.filter(i => i.kind === 'frontmatter').length} (${articlesResolved} real prose)  | inscriptions: ${tocEntries.length}  | figures: ${figures.length}  | bibliography entries: ${biblioKeys.size}`);
console.log(`  references resolved to a sigle: ${biblioKeys.size - unresolvedRefs.length}/${biblioKeys.size}${unresolvedRefs.length ? `  | dangling: ${unresolvedRefs.join(', ')}` : ''}`);
console.log(`  sections: ${Object.entries(sel.sections).filter(([, v]) => v).map(([k]) => k).join(', ')}`);
console.log(`  → ${OUT}/`);
