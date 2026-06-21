#!/usr/bin/env node
// build-articles.mjs — migrate the Publication/ essays + research articles + front
// matter into data/articles/ (TEI prose kept) + an index + bilingual HTML fragments
// (web "Research" section) + the real volume→article map from Publication/volumes.xml.
//
// Rendering is a proper recursive TEI→HTML pass (via @xmldom/xmldom): full block +
// inline markup, FOOTNOTES (<note> numbered, collected into a Notes section with
// back-links), FIGURES (<figure>/<graphic> numbered + captioned), and CROSS-REFERENCES
// (<ref|ptr type="biblio"> resolved to the sigle from biblio/index.json; internal
// #pointers resolved to "fig. N" / "[N]" via a first numbering pass).
import { readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { DOMParser } from '@xmldom/xmldom';

const SRC = process.env.SUTRAS_DATA || `${process.env.HOME}/repos/GitHub/sutras-data`;
const PUB = join(SRC, 'Publication');
const OUT = 'data/articles';
const FRAG = join(OUT, 'fragments');
mkdirSync(FRAG, { recursive: true });

const IMAGE_BASE = 'https://sutras.adw.uni-heidelberg.de/images/';
// bibliography for cross-reference resolution (id -> {sigle, citation})
const biblio = existsSync('data/biblio/index.json') ? JSON.parse(readFileSync('data/biblio/index.json', 'utf8')) : {};
const ARTICLES = {}; // id -> title, for cross-essay <ref> resolution (populated in a pre-pass below)

const VOLUME_ID_ALIASES = {
  IntroLL: 'IntroductionLL', BiFei_shisong: 'BiFei', Zhengyan_Huangshiyai: 'Zhengyan',
  ZhouYing_Taishandaxuekao: 'Zhouying', Site_WFY_Section_G: 'Section_G',
  Site_WFY_Section_AandB: 'Section_AandB_LL', Site_WFY_Section_C: 'Section_C_LL',
  Chen_Foxinghaizang: 'Chen_Foxing_haizang',
  Overbey_Perfection_of_Wisdom: 'Overbey_Perfection_as_taught_in_sutras',
  Tsai_Jubilant_Corona: 'Sassmann_Tsai_ushinishavijaya',
  Site_WFY_Section_E_F: 'Section_E_F', Site_WFY_Section_H: 'Section_H', Intro_Sichuan7: 'Sichuan7_intro',
};

const txt = (x, t) => { const m = x.match(new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)</${t}>`)); return m ? m[1].replace(/<[^>]+>/g, '').trim() : ''; };
const esc = s => s.replace(/&(?!amp;|lt;|gt;|#)/g, '&amp;');
const H = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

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

const SCAFFOLD_ID = /template|^GA_LL_|^Sitestocome|List_2018$/i;
const isScaffold = (id, title) =>
  SCAFFOLD_ID.test(id) || /\bXY\b/.test(title) || /^\s*-->/.test(title) || !title.trim();
const SUPERSEDED_ID = /(?:_old|backup\d)/i;

// strip stray secrets / contact PII from the source before it ships (build-time, so a
// rebuild reproduces clean output without hand-editing data/articles/).
const CRED_RE = /(:\/\/)[^/@"\s]+:[^/@"\s]+@/g;
const EMAIL_RE = /[A-Za-z0-9._%+][A-Za-z0-9._%+-]*@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const sanitise = (xml) => xml.replace(CRED_RE, '$1').replace(EMAIL_RE, '[email removed]');

/* ----------------------------- TEI renderer ----------------------------- */
const lname = n => (n.localName || n.tagName || n.nodeName || '').replace(/^.*:/, '');
const sigleOf = t => (biblio[t] ? (biblio[t].sigle || t) : t);
// Chinese must never be italic — mark CJK italic runs so CSS can keep them upright
const isCJK = s => /[㐀-鿿豈-﫿]/.test(s || '');

// pass 1: number every <figure> and <note> in document order, recording xml:id → N
// pass 1: number <note>s and xml:id'd <figure>s in document order so forward pointers resolve
function numberPass(node, ctx) {
  if (node.nodeType === 1) {
    const t = lname(node);
    if (t === 'note') { ctx.noteTotal++; const id = node.getAttribute('xml:id'); if (id) ctx.noteIds[id] = ctx.noteTotal; }
  }
  for (let c = node.firstChild; c; c = c.nextSibling) numberPass(c, ctx);
}
function kids(node, ctx) { let s = ''; for (let c = node.firstChild; c; c = c.nextSibling) s += render(c, ctx); return s; }

const IMG_RE = /\.(jpe?g|png|gif|tiff?|svg)$/i;
// Build ONE figure pool per document (walking BOTH language divs), numbered in document
// order and keyed by every alias (xml:id + each <graphic url> + bare image filenames used
// in <ptr>). Both language fragments share these numbers + captions, so the figures show in
// EITHER language even though the <figure> elements physically live in only one <div>.
function buildFigPool(doc) {
  const pool = {}; let n = 0;
  const ensure = (key) => { if (key && !pool[key]) pool[key] = { num: ++n, urls: [], capZhNode: null, capEnNode: null }; return key ? pool[key] : null; };
  const walk = (node) => {
    if (node.nodeType === 1) {
      const t = lname(node);
      if (t === 'figure') {
        const urls = []; let zhNode = null, enNode = null;
        for (let c = node.firstChild; c; c = c.nextSibling) {
          if (c.nodeType !== 1) continue; const ct = lname(c);
          if (ct === 'graphic') { const u = c.getAttribute('url'); if (u) urls.push(u); }
          else if (ct === 'head' || ct === 'figDesc' || ct === 'caption') {
            const lng = c.getAttribute('xml:lang') || '';
            if (lng.startsWith('zh') || lng === 'lzh') zhNode = zhNode || c; else enNode = enNode || c;
          }
        }
        const key = node.getAttribute('xml:id') || urls[0] || '';
        const e = ensure(key);
        if (e) {
          if (!e.urls.length) e.urls = urls.length ? urls.slice() : (IMG_RE.test(key) ? [key] : []);
          e.capZhNode = e.capZhNode || zhNode; e.capEnNode = e.capEnNode || enNode;
          for (const u of urls) if (!pool[u]) pool[u] = e;
        }
      } else if (t === 'ref' || t === 'ptr') {
        const tg = (node.getAttribute('target') || '').replace(/^#/, '');
        if (IMG_RE.test(tg)) { const e = ensure(tg); if (e && !e.urls.length) e.urls = [tg]; }
      }
    }
    for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
  };
  walk(doc.documentElement);
  return pool;
}

// Render one pooled figure as a floated, click-to-zoom block (caption in the active language).
function figureBlock(e, ctx, rend) {
  if (!e || ctx.figRendered.has(e.num)) return '';
  ctx.figRendered.add(e.num);
  const capNode = ctx.lang === 'zh' ? (e.capZhNode || e.capEnNode) : (e.capEnNode || e.capZhNode);
  const cap = capNode ? kids(capNode, ctx).trim() : '';
  const imgs = (e.urls || []).map((u) => { const full = IMAGE_BASE + u.replace(/^\/+/, ''); return `<a class="fig-zoom" href="${H(full)}" data-full="${H(full)}"><img src="${H(full)}" alt="" loading="lazy"></a>`; }).join('');
  if (!imgs) return '';
  const cls = 'tei-figure' + (/(left|right|center|float|page|full)/i.test(rend || '') ? ' fig-' + rend.match(/(left|right|center|float|page|full)/i)[1].toLowerCase() : '');
  return `<figure id="fig-${e.num}" class="${cls}">${imgs}<figcaption>${ctx.figLabel} ${e.num}.${cap ? ' ' + cap : ''}</figcaption></figure>`;
}

function render(n, ctx) {
  if (n.nodeType === 3) return H(n.nodeValue);
  if (n.nodeType !== 1) return '';
  const t = lname(n), A = k => n.getAttribute(k) || '';
  const xid = A('xml:id');
  const anchor = (xid && REFERENCED.has(xid)) ? ` id="${H(xid)}"` : '';
  switch (t) {
    case 'p': {
      const i = kids(n, ctx).trim();
      let extra = '';
      if (ctx.pendingFigs.length) { for (const e of ctx.pendingFigs) extra += figureBlock(e, ctx, ''); ctx.pendingFigs = []; }
      return i ? `<p${anchor}>${i}</p>${extra}` : extra;
    }
    case 'head': { const ty = A('type'); if (ty === 'author') return `<p class="article-author">${kids(n, ctx)}</p>`; const tag = ty === 'subtitle' ? 'h3' : 'h2'; return `<${tag}${anchor}>${kids(n, ctx)}</${tag}>`; }
    case 'hi': { const r = A('rend'); const z = isCJK(n.textContent) ? ' lang="zh"' : ''; if (/bold/.test(r)) return `<strong${z}>${kids(n, ctx)}</strong>`; if (/italic/.test(r)) return `<em${z}>${kids(n, ctx)}</em>`; if (/super/.test(r)) return `<sup>${kids(n, ctx)}</sup>`; if (/sub/.test(r)) return `<sub>${kids(n, ctx)}</sub>`; if (/underline/.test(r)) return `<u>${kids(n, ctx)}</u>`; return `<span class="hi"${z}>${kids(n, ctx)}</span>`; }
    case 'emph': return `<em${isCJK(n.textContent) ? ' lang="zh"' : ''}>${kids(n, ctx)}</em>`;
    case 'foreign': { const l = A('xml:lang'); return `<span class="foreign"${l ? ` lang="${H(l)}"` : ''}>${kids(n, ctx)}</span>`; }
    case 'title': return `<i class="title"${isCJK(n.textContent) ? ' lang="zh"' : ''}>${kids(n, ctx)}</i>`;
    case 'term': return `<span class="term">${kids(n, ctx)}</span>`;
    case 'q': case 'quote': return `<blockquote>${kids(n, ctx)}</blockquote>`;
    case 'cit': return `<blockquote class="cit">${kids(n, ctx)}</blockquote>`;
    case 'list': return `<ul class="tei-list"${anchor}>${kids(n, ctx)}</ul>`;
    case 'item': return `<li${anchor}>${kids(n, ctx)}</li>`;
    case 'label': return `<strong class="label">${kids(n, ctx)}</strong>`;
    case 'table': return `<table class="tei-table"${anchor}><tbody>${kids(n, ctx)}</tbody></table>`;
    case 'row': return `<tr>${kids(n, ctx)}</tr>`;
    case 'cell': { const tg = A('role') === 'label' ? 'th' : 'td'; return `<${tg}>${kids(n, ctx)}</${tg}>`; }
    case 'lb': return '<br>';
    case 'lg': return `<div class="lg"${anchor}>${kids(n, ctx)}</div>`;
    case 'l': return `<div class="l">${kids(n, ctx)}</div>`;
    case 'space': return ' ';
    case 'pb': case 'milestone': return '';
    case 'anchor': return anchor ? `<span${anchor}></span>` : '';
    case 'note': {
      const num = ++ctx.noteN; const html = kids(n, ctx).trim();
      ctx.notes.push({ num, html });
      return `<sup class="fn-ref" id="fnref-${num}"><a href="#fn-${num}">${num}</a></sup>`;
    }
    case 'ref': case 'ptr': {
      const ty = A('type'), target = A('target'), label = t === 'ref' ? kids(n, ctx).trim() : '';
      if (!target) return label;
      if (ty === 'biblio' || (!target.startsWith('#') && biblio[target])) {
        const b = biblio[target], cite = b ? H(b.citation || '') : '';
        return `<span class="cite"${cite ? ` title="${cite}"` : ''}>${label ? `${H(sigleOf(target))} ${label}` : H(sigleOf(target))}</span>`;
      }
      if (/^https?:/.test(target)) return `<a href="${H(target)}" target="_blank" rel="noopener">${label || H(target)}</a>`;
      const r = target.replace(/^#/, '');
      // figure reference (bare image filename) → show the image inline at first mention, link after
      if (IMG_RE.test(r)) {
        const e = ctx.figpool[r];
        if (e) { if (!ctx.figRendered.has(e.num)) ctx.pendingFigs.push(e); return `<a class="figref" href="#fig-${e.num}">${label || e.num}</a>`; }
        return `<a class="figref" href="${H(IMAGE_BASE + r)}" target="_blank" rel="noopener">${label || '↗'}</a>`;
      }
      if (ctx.noteIds[r]) return `<a class="xref" href="#fn-${ctx.noteIds[r]}">[${ctx.noteIds[r]}]</a>`;
      // cross-reference to an anchor in THIS essay, or to ANOTHER article (data-essay rewritten
      // to a base-aware href client-side; same-essay anchors are plain in-page #links)
      if (ctx.ownIds.has(r)) return `<a class="xref" href="#${H(r)}">${label || '§'}</a>`;
      if (ANCHORMAP[r] && ANCHORMAP[r] !== ctx.essayId) return `<a class="xref" data-essay="${H(ANCHORMAP[r])}" data-anchor="${H(r)}" href="#">${label || H(ARTICLES[ANCHORMAP[r]] || ANCHORMAP[r])}</a>`;
      if (ARTICLES[r] && r !== ctx.essayId) return `<a class="xref" data-essay="${H(r)}" href="#">${label || H(ARTICLES[r] || r)}</a>`;
      return label;
    }
    case 'figure': {
      let key = A('xml:id');
      if (!key || !ctx.figpool[key]) { for (let c = n.firstChild; c; c = c.nextSibling) { if (c.nodeType === 1 && lname(c) === 'graphic') { const u = c.getAttribute('url'); if (u && ctx.figpool[u]) { key = u; break; } } } }
      return figureBlock(ctx.figpool[key], ctx, A('rend'));
    }
    case 'graphic': { const u = A('url'); if (!u) return ''; const e = ctx.figpool[u]; if (e) return figureBlock(e, ctx, A('rend')); const full = IMAGE_BASE + u.replace(/^\/+/, ''); return `<a class="fig-zoom" href="${H(full)}" data-full="${H(full)}"><img src="${H(full)}" alt="" loading="lazy"></a>`; }
    case 'bibl': return `<span class="bibl">${kids(n, ctx)}</span>`;
    case 'div': return anchor ? `<div${anchor}>${kids(n, ctx)}</div>` : kids(n, ctx);
    case 'body': default: return anchor ? `<span${anchor}></span>${kids(n, ctx)}` : kids(n, ctx);
  }
}

function renderLangDiv(divNode, lang, opts) {
  const ctx = { notes: [], noteIds: {}, noteTotal: 0, noteN: 0, lang, figLabel: lang === 'zh' ? '圖' : 'Fig.',
    figpool: opts.figpool, figRendered: new Set(), pendingFigs: [], ownIds: opts.ownIds, essayId: opts.essayId };
  numberPass(divNode, ctx);
  let html = kids(divNode, ctx).replace(/\n{3,}/g, '\n\n').trim();
  // emit any figures referenced but not yet shown, then (for completeness) any pooled figure
  // that never appeared in THIS language fragment — so every image is visible in both languages
  let tail = '';
  for (const e of ctx.pendingFigs) tail += figureBlock(e, ctx, '');
  ctx.pendingFigs = [];
  const leftovers = Object.values(ctx.figpool).filter((e) => !ctx.figRendered.has(e.num));
  const uniq = [...new Map(leftovers.map((e) => [e.num, e])).values()].sort((a, b) => a.num - b.num);
  for (const e of uniq) tail += figureBlock(e, ctx, '');
  if (tail) html += `\n<aside class="figure-pool">${tail}</aside>`;
  if (ctx.notes.length) {
    const heading = lang === 'zh' ? '註釋' : 'Notes';
    html += `\n<section class="footnotes"><h2>${heading}</h2><ol>` +
      ctx.notes.map(nt => `<li id="fn-${nt.num}">${nt.html} <a href="#fnref-${nt.num}" class="fn-back" aria-label="back to text">↩</a></li>`).join('') +
      `</ol></section>`;
  }
  return html;
}

// find the top-level language section divs (a <div xml:lang> with no xml:lang div ancestor)
function langDivs(doc) {
  const out = [];
  const all = doc.getElementsByTagName('div');
  for (let i = 0; i < all.length; i++) {
    const d = all[i], lang = d.getAttribute('xml:lang');
    if (!lang) continue;
    let anc = d.parentNode, nested = false;
    while (anc && anc.nodeType === 1) { if (lname(anc) === 'div' && anc.getAttribute('xml:lang')) { nested = true; break; } anc = anc.parentNode; }
    if (!nested) out.push([lang.replace(/^lzh$|^zh-.*$/, 'zh').slice(0, 2) === 'zh' ? 'zh' : lang.slice(0, 2) === 'en' ? 'en' : lang, d]);
  }
  return out;
}

/* ------------------------------- migrate -------------------------------- */
const parser = new DOMParser({ onError: () => {} });

// pre-pass: build (a) ARTICLES id->title, (b) ANCHORMAP xml:id->owning-essay for cross-article
// refs, and (c) REFERENCED = every ref/ptr target, so we only emit anchor ids that are linked to.
const ANCHORMAP = {};       // xml:id -> essay id that defines it
const REFERENCED = new Set(); // every ref/ptr target (without leading #)
for (const f of xmlFiles(PUB)) {
  const x = readFileSync(f, 'utf8'); if (!/<TEI\b/.test(x)) continue;
  const id = (x.match(/<TEI\b[^>]*xml:id="([^"]+)"/) || [, basename(f, '.xml')])[1];
  ARTICLES[id] = txt((x.match(/<titleStmt>([\s\S]*?)<\/titleStmt>/) || [, ''])[1], 'title') || id;
  for (const m of x.matchAll(/\bxml:id="([^"]+)"/g)) if (!ANCHORMAP[m[1]]) ANCHORMAP[m[1]] = id;
  for (const m of x.matchAll(/<(?:ref|ptr)\b[^>]*\btarget="([^"]+)"/g)) REFERENCED.add(m[1].replace(/^#/, ''));
}

const index = [];
let bilingual = 0, parseFail = 0, totalNotes = 0, totalRefs = 0;

for (const f of xmlFiles(PUB)) {
  const raw = readFileSync(f, 'utf8');
  const xml = sanitise(raw);
  if (!/<TEI\b/.test(xml)) continue;
  const id = (xml.match(/<TEI\b[^>]*xml:id="([^"]+)"/) || [, basename(f, '.xml')])[1];
  let title = txt((xml.match(/<titleStmt>([\s\S]*?)<\/titleStmt>/) || [, ''])[1], 'title');
  const bodyStr = (xml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/) || [, ''])[1];
  if (!title) title = txt(bodyStr, 'head');
  const ser = xml.match(/<seriesStmt>([\s\S]*?)<\/seriesStmt>/);
  const volume = ser ? (ser[1].match(/<title\b[^>]*\bn="([^"]+)"/) || [, ''])[1] : '';
  const chapter = ser ? (ser[1].match(/<biblScope\b[^>]*\bn="([^"]+)"/) || [, ''])[1] : '';

  let langs = [], hasText = false;
  let doc = null;
  try { doc = parser.parseFromString(xml, 'text/xml'); if (!doc || !doc.documentElement) { doc = null; parseFail++; } } catch (e) { doc = null; parseFail++; }
  if (doc) {
    const divs = langDivs(doc);
    langs = [...new Set(divs.map(d => d[0]))];
    if (langs.includes('zh') && langs.includes('en')) bilingual++;
    const figpool = buildFigPool(doc);
    const ownIds = new Set([...xml.matchAll(/\bxml:id="([^"]+)"/g)].map(m => m[1]));
    for (const [lang, div] of divs) {
      const html = renderLangDiv(div, lang, { figpool, ownIds, essayId: id });
      if (html.replace(/<[^>]+>/g, '').trim()) {
        writeFileSync(join(FRAG, `${id}.${lang}.html`), `<article class="essay" lang="${lang}" data-id="${id}">\n${html}\n</article>\n`);
        hasText = true;
        totalNotes += (html.match(/class="fn-ref"/g) || []).length;
        totalRefs += (html.match(/class="cite"/g) || []).length;
      }
    }
  }

  if (xml !== raw) writeFileSync(join(OUT, `${id}.xml`), xml); else copyFileSync(f, join(OUT, `${id}.xml`));
  const publish = hasText && !isScaffold(id, title) && !SUPERSEDED_ID.test(id);
  index.push({ id, type: typeOf(id), title, volume, chapter, langs, hasText, publish });
}

const vxml = readFileSync(join(PUB, 'volumes.xml'), 'utf8');
const volumes = {};
for (const v of vxml.matchAll(/<volume\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/volume>/g))
  volumes[v[1]] = [...v[2].matchAll(/<article\b[^>]*\bid="([^"]+)"/g)].map(m => VOLUME_ID_ALIASES[m[1]] || m[1]);

writeFileSync(join(OUT, 'index.json'), JSON.stringify(index));
writeFileSync(join(OUT, 'volumes.json'), JSON.stringify(volumes, null, 2));

const ids = new Set(index.map(a => a.id));
const refd = [...new Set(Object.values(volumes).flat())];
const byType = {};
for (const a of index) byType[a.type] = (byType[a.type] || 0) + 1;
console.log(`articles: ${index.length} | bilingual: ${bilingual} | with prose: ${index.filter(a => a.hasText).length} | publishable: ${index.filter(a => a.publish).length} | parse-fail: ${parseFail}`);
console.log(`rendered: ${totalNotes} footnote markers, ${totalRefs} resolved biblio citations`);
console.log('by type:', byType);
console.log(`volumes: ${Object.keys(volumes).length}, refs ${refd.filter(r => ids.has(r)).length}/${refd.length} resolve`);
console.log(`fragments: ${readdirSync(FRAG).length}`);
