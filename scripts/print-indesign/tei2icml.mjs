#!/usr/bin/env node
// tei2icml.mjs — EpiDoc-CN edition → an Adobe InCopy/InDesign ICML story.
// DOM-free. Each catalogue component (header, figure, transcription, translation,
// apparatus, properties, references) is GATED by a `components` set, so a selection
// profile decides exactly what gets exported. Style names are emitted by reference
// only — geometry/colour/font live in the designer's InDesign template (the contract).
import { readFileSync } from 'node:fs';

const ICML_HEAD =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<?aid style="50" type="snippet" readerVersion="6.0" featureSet="257" product="8.0(370)" ?>\n' +
  '<?aid SnippetType="InCopyInterchange"?>';

export const COMPONENTS = ['header', 'figure', 'transcription', 'translation', 'apparatus', 'properties', 'references'];

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Decode XHTML entities (the XML five + numeric char refs) back to characters. &amp; is
// decoded LAST so a literal "&lt;" stored as "&amp;lt;" stays "&lt;" rather than collapsing
// to "<". cr()'s esc() then re-escapes correctly, so a fragment "[而&gt;如]" round-trips to
// the character ">" in InDesign instead of the literal four-char string "&gt;".
const decodeEntities = s => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&amp;/g, '&');
// one fragment-HTML run → plain text ready for cr(): strip tags FIRST (so escaped <…> in the
// text survives as literal), THEN decode entities.
const plainText = raw => decodeEntities(raw.replace(/<[^>]+>/g, '')).trim();
const cr = (style, text) =>
  `<CharacterStyleRange AppliedCharacterStyle="CharacterStyle/${style}"><Content>${esc(text)}</Content></CharacterStyleRange>`;
const para = (style, ranges) =>
  `  <ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/${style}">\n    ${[].concat(ranges).join('\n    ')}\n  </ParagraphStyleRange>`;
// every story shares one wrapper so all ICML emission lives here (one schema seam).
const storyWrap = (self, P) =>
  `${ICML_HEAD}\n<Story Self="story_${esc(self)}" AppliedTOCStyle="n" TrackChanges="false" StoryTitle="${esc(self)}">\n${P.join('\n')}\n</Story>\n`;

const pick = (xml, re) => { const m = xml.match(re); return m ? m[1].trim() : ''; };

// edition <ab> inner → [{col, ranges:[{variant,text}]}] (carving columns only)
function columns(xml) {
  const ed = pick(xml, /<div type="edition"[^>]*>([\s\S]*?)<\/div>/);
  const ab = pick(ed, /<ab>([\s\S]*?)<\/ab>/) || ed;
  const out = []; let cur = null;
  for (const tok of ab.split(/(<lb n="[^"]*"\s*\/>|<g\b[^>]*>[\s\S]*?<\/g>)/)) {
    const lb = tok.match(/^<lb n="([^"]*)"\s*\/>$/);
    if (lb) { if (/^\d+$/.test(lb[1])) { cur = { col: lb[1], runs: [] }; out.push(cur); } continue; }
    if (!cur || !tok) continue;
    const g = tok.match(/^<g\b([^>]*)>([\s\S]*?)<\/g>$/);
    if (g) { const t = g[2].replace(/<[^>]+>/g, ''); if (t) cur.runs.push({ variant: /rend="variant"/.test(g[1]), text: t }); }
    else { const t = tok.replace(/<[^>]+>/g, ''); if (t) cur.runs.push({ variant: false, text: t }); }
  }
  return out;
}

export function getRefs(xml) {
  return [...xml.matchAll(/<bibl><ref target="#([^"]+)"\/>(?:<citedRange[^>]*>([^<]*)<\/citedRange>)?<\/bibl>/g)]
    .map(m => ({ key: m[1], pages: m[2] || '' }));
}

// Build the ICML story for one edition. opts: {components:Set, figNo:number}
export function editionToStory(xml, opts = {}) {
  const comp = opts.components || new Set(COMPONENTS);
  const id = pick(xml, /<TEI[^>]*xml:id="([^"]+)"/);
  const zhTitle = pick(xml, /<title xml:lang="zh">([\s\S]*?)<\/title>/);
  const enTitle = pick(xml, /<title xml:lang="en">([\s\S]*?)<\/title>/);
  const P = [];

  if (comp.has('header')) {
    P.push(para('entry-heading-en', cr('latin', id.replace(/_/g, ' '))));
    if (zhTitle) P.push(para('entry-heading-zh', cr('cjk', zhTitle)));
    if (enTitle) P.push(para('entry-heading-en', cr('latin', enTitle)));
  }
  if (comp.has('figure') && opts.figNo) {
    P.push(para('caption', cr('latin', `Figure ${opts.figNo}.  圖 ${opts.figNo}  [stone image — placed asset]`)));
  }
  if (comp.has('transcription')) {
    P.push(para('subhead-4', cr('latin', 'Transcription 隸定録文')));
    for (const c of columns(xml)) {
      const ranges = [cr('latin', `${c.col} `)];
      for (const r of c.runs) ranges.push(cr(r.variant ? 'variant-glyph' : 'cjk', r.text));
      P.push(para('transcription-line', ranges));
    }
  }
  if (comp.has('translation')) {
    const tr = [...xml.matchAll(/<div type="translation"[^>]*>([\s\S]*?)<\/div>/g)]
      .flatMap(m => [...m[1].matchAll(/<p>([\s\S]*?)<\/p>/g)].map(p => p[1].replace(/<[^>]+>/g, '').trim()));
    if (tr.length) { P.push(para('subhead-4', cr('latin', 'Translation 英譯'))); for (const t of tr) P.push(para('translation', cr('latin', t))); }
  }
  if (comp.has('apparatus')) {
    const apps = [...xml.matchAll(/<app>([\s\S]*?)<\/app>/g)].map(m => m[1]);
    if (apps.length) {
      P.push(para('subhead-4', cr('latin', 'Apparatus criticus')));
      for (const a of apps) {
        const lem = a.match(/<lem\b([^>]*)>([\s\S]*?)<\/lem>/);
        const rdgs = [...a.matchAll(/<rdg\b([^>]*)>([\s\S]*?)<\/rdg>/g)];
        const wit = at => (at.match(/wit="([^"]*)"/) || [, ''])[1];
        const ranges = [cr('cjk', lem ? lem[2].replace(/<[^>]+>/g, '') : ''), cr('latin', ` (${lem ? wit(lem[1]) : ''})  ]  `)];
        rdgs.forEach(([, at, t], i) => { if (i) ranges.push(cr('latin', ' · ')); ranges.push(cr('cjk', t.replace(/<[^>]+>/g, '')), cr('latin', ` (${wit(at)})`)); });
        P.push(para('apparatus', ranges));
      }
    }
  }
  if (comp.has('properties')) {
    const w = pick(xml, /<width quantity="([^"]+)"/), h = pick(xml, /<height quantity="([^"]+)"/);
    const cond = pick(xml, /<condition>([\s\S]*?)<\/condition>/);
    const rows = [];
    if (h || w) rows.push(`Dimensions: ${h || '?'} × ${w || '?'} cm`);
    if (cond) rows.push(`Condition: ${cond}`);
    if (rows.length) { P.push(para('table-header', cr('latin', 'Properties 形制'))); for (const r of rows) P.push(para('table-cell', cr('latin', r))); }
  }
  if (comp.has('references')) {
    const refs = getRefs(xml);
    const biblio = opts.biblio || {};                       // MODS index: key → {sigle, citation, …}
    if (refs.length) {
      P.push(para('subhead-4', cr('latin', 'References 著録')));
      for (const r of refs) {
        const sigle = biblio[r.key] ? biblio[r.key].sigle : r.key;   // resolve raw key → sigle; key is the visible fallback for dangling refs
        P.push(para('reference', [cr('sigle', sigle), cr('latin', r.pages ? `, ${r.pages}.` : '.')]));
      }
    }
  }

  return storyWrap(id, P);
}

// ---- front-matter / generated stories (consume the migrated articles + biblio index) ----

// One front-matter article (preface, site-intro, …) → an ICML story, rendered from the
// already-built bilingual prose fragments (data/articles/fragments/<id>.<lang>.html) so the
// print prose matches the web "Research" view exactly. Returns null if no fragment exists.
export function articleToStory(id, opts = {}) {
  const dir = opts.articlesDir || 'data/articles';
  const langs = opts.langs || ['zh', 'en'];
  const P = [];
  for (const lang of langs) {
    let html;
    try { html = readFileSync(`${dir}/fragments/${id}.${lang}.html`, 'utf8'); } catch { continue; }
    const cjk = lang === 'zh';
    for (const m of html.matchAll(/<(h2|h3)(?:\s+class="[^"]*")?>([\s\S]*?)<\/\1>|<p(?:\s+class="([^"]*)")?>([\s\S]*?)<\/p>/g)) {
      const head = m[2], pCls = m[3], pTxt = m[4];
      if (head !== undefined) {
        const t = plainText(head);
        if (t) P.push(para(m[1] === 'h3' ? 'subhead-4' : (cjk ? 'entry-heading-zh' : 'entry-heading-en'), cr(cjk ? 'cjk' : 'latin', t)));
      } else {
        const t = plainText(pTxt);
        if (t) P.push(para(pCls === 'article-author' ? 'caption' : 'body', cr(cjk ? 'cjk' : 'latin', t)));
      }
    }
  }
  return P.length ? storyWrap(id, P) : null;
}

// Heading-only fallback when a front-matter node points at no migrated article.
export function frontmatterStory(node) {
  const P = [];
  if (node.nameZh) P.push(para('entry-heading-zh', cr('cjk', node.nameZh)));
  P.push(para('entry-heading-en', cr('latin', node.nameEn || node.id || 'Front matter')));
  return storyWrap(node.id || 'frontmatter', P);
}

// Generated table of contents: [{name, pos}] → ICML story.
export function tocStory(rows, opts = {}) {
  const P = [para('subhead-3', cr('latin', opts.title || 'Contents 目次'))];
  for (const r of rows) P.push(para('reference', [cr('cjk', r.name), cr('latin', `  …  ${r.pos}`)]));
  return storyWrap('toc', P);
}

// Recomputed back-matter bibliography: [{sigle, citation}] → ICML story (sigle small-caps
// + full citation). Caller passes only the INCLUDED references, already sorted + de-duped.
export function bibliographyStory(entries, opts = {}) {
  const P = [para('subhead-3', cr('latin', opts.title || 'Bibliography 參考文獻'))];
  for (const e of entries) P.push(para('reference', [cr('sigle', e.sigle), cr('latin', e.citation ? `  ${e.citation}` : '')]));
  return storyWrap('bibliography', P);
}

// CLI: tei2icml.mjs <edition.xml> [comp,comp,...]
if (import.meta.url === `file://${process.argv[1]}`) {
  const [file, comps] = process.argv.slice(2);
  const xml = readFileSync(file, 'utf8');
  const set = comps ? new Set(comps.split(',')) : new Set(COMPONENTS);
  const icml = editionToStory(xml, { components: set, figNo: 1 });
  const paras = (icml.match(/AppliedParagraphStyle/g) || []).length;
  const styles = [...new Set([...icml.matchAll(/Style\/([a-z0-9-]+)/g)].map(m => m[1]))];
  process.stderr.write(`components=${[...set].join(',')}  paragraphs=${paras}  styles=${styles.join(' ')}\n`);
  process.stdout.write(icml);
}
