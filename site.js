/* site.js — shared chrome, i18n, and data helpers for the static StoneSutras site.
   Dependency-free. Every page includes this once; it injects the header/footer,
   wires the en/zh toggle (state in localStorage, the same convention the eXist
   client-rendered pages used), and exposes SS.* helpers for fetching + rendering
   the CI-built JSON / HTML-fragment artifacts under ./data. */
(function () {
  'use strict';

  const DATA = './data';
  // Images are NOT in the repo — the production host serves them (same as the ODD).
  const IMAGE_BASE = 'https://sutras.adw.uni-heidelberg.de/images/';
  const LANG_KEY = 'bss-lang';

  /* ---------------- i18n ---------------- */
  let _lang = localStorage.getItem(LANG_KEY) || 'en';
  const _langListeners = [];
  const lang = () => _lang;
  function setLang(l) {
    _lang = l; localStorage.setItem(LANG_KEY, l);
    document.documentElement.setAttribute('lang', l);
    document.body && document.body.setAttribute('data-lang', l);
    _updateChrome();
    _langListeners.forEach(fn => { try { fn(l); } catch (e) { console.error(e); } });
  }
  // pick the active-language string; fall back to the other if one side is empty
  const T = (en, zh) => _lang === 'zh' ? (zh != null && zh !== '' ? zh : en) : (en != null && en !== '' ? en : zh);
  function onLang(fn) { _langListeners.push(fn); fn(_lang); }   // run now + on every change

  /* ---------------- controlled vocabularies ---------------- */
  const DYN = {
    beiwei: ['Northern Wei', '北魏'], dongwei: ['Eastern Wei', '東魏'],
    beiqi: ['Northern Qi', '北齊'], beizhou: ['Northern Zhou', '北周'],
    sui: ['Sui', '隋'], tang: ['Tang', '唐'], wudai: ['Five Dynasties', '五代'],
    beisong: ['Northern Song', '北宋'], jin: ['Jin', '金'],
    ming: ['Ming', '明'], qing: ['Qing', '清']
  };
  const GENRE = {
    kejing: ['Carved sutra', '刻經'], tiji: ['Colophon / record', '題記'],
    foming: ['Buddha-names', '佛名']
  };
  const dynLabel = code => { const d = DYN[code]; return d ? T(d[0], d[1]) : (code || ''); };
  const genreLabel = code => { const g = GENRE[code]; return g ? T(g[0], g[1]) : (code || ''); };
  // prettify a volume key for display: "shandong_volume2" -> "Shandong Volume 2"
  const prettyVolume = key => String(key || '')
    .replace(/_/g, ' ').replace(/(\d+)/g, ' $1')
    .trim().split(/\s+/)
    .map(w => w ? w.charAt(0).toUpperCase() + w.slice(1) : w).join(' ');

  /* ---------------- fetch + DOM helpers ---------------- */
  const _cache = {};
  async function fetchJSON(path) {
    if (_cache[path]) return _cache[path];
    const r = await fetch(path);
    if (!r.ok) throw new Error(`${path} → ${r.status}`);
    const j = await r.json(); _cache[path] = j; return j;
  }
  async function fetchText(path) {
    const r = await fetch(path);
    if (!r.ok) throw new Error(`${path} → ${r.status}`);
    return r.text();
  }
  // el('div', {class:'x', text:'hi', html:'<b>', onclick:fn, href:'…', dataset:{id:1}}, child, child)
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k === 'html') n.innerHTML = v;
      else if (k === 'dataset') Object.assign(n.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') n[k] = v;
      else n.setAttribute(k, v);
    }
    for (const c of kids.flat(Infinity)) {
      if (c == null || c === false) continue;
      n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    }
    return n;
  }
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const param = name => new URLSearchParams(location.search).get(name);
  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
  const imageURL = rel => IMAGE_BASE + String(rel).replace(/^\/+/, '');

  /* ---------------- place register ---------------- */
  let _placesPromise = null;
  function loadPlaces() {
    if (_placesPromise) return _placesPromise;
    _placesPromise = fetchText(`${DATA}/registers/places.xml`).then(txt => {
      const doc = new DOMParser().parseFromString(txt, 'application/xml');
      const out = {};
      for (const p of doc.querySelectorAll('place')) {
        const id = p.getAttribute('xml:id');
        if (!id) continue;
        let zh = '', roman = '';
        for (const pn of p.querySelectorAll('placeName')) {
          const l = pn.getAttribute('xml:lang') || '';
          const t = (pn.textContent || '').trim();
          if (l === 'zh-Latn-pinyin') roman = t; else if (t) zh = t;
        }
        const region = (p.querySelector('region') || {}).textContent || '';
        const geo = p.querySelector('geo');
        let lat = null, lon = null;
        if (geo) { const a = (geo.textContent || '').trim().split(/\s+/); lat = +a[0]; lon = +a[1]; }
        out[id] = { id, zh, roman, region: region.trim(), lat: isFinite(lat) ? lat : null, lon: isFinite(lon) ? lon : null, type: p.getAttribute('type') || '' };
      }
      return out;
    });
    return _placesPromise;
  }
  // human label for a place id, honoring the language toggle
  function siteLabel(id, places) {
    if (!id || id === 'place-unsited') return T('Unsited', '未詳出處');
    const p = places && places[id];
    if (!p) return id.replace(/^place-/, '');
    return T(p.roman || p.zh || id.replace(/^place-/, ''), p.zh || p.roman || id.replace(/^place-/, ''));
  }

  /* ---------------- chrome (header + footer) ---------------- */
  const NAV = [
    { href: 'browse.html', en: 'Browse', zh: '目録' },
    { href: 'search.html', en: 'Search', zh: '檢索' },
    { href: 'map.html', en: 'Map', zh: '地圖' },
    { href: 'characters.html', en: 'Characters', zh: '字形' },
    { href: 'research.html', en: 'Research', zh: '研究' },
    { href: 'bibliography.html', en: 'Bibliography', zh: '文獻' },
    { href: 'gazetteer.html', en: 'Places', zh: '地名' },
    { href: 'authors.html', en: 'Names', zh: '人名' }
  ];
  const _here = (location.pathname.split('/').pop() || 'index.html') || 'index.html';

  function _buildChrome() {
    const header = document.getElementById('site-header') || el('header', { id: 'site-header' });
    if (!header.parentNode) document.body.insertBefore(header, document.body.firstChild);
    header.innerHTML = '';
    const brand = el('a', { class: 'brand', href: 'index.html' },
      el('span', { text: 'Stone Sutras' }), el('span', { class: 'zh', text: '石經' }));
    const links = el('nav', { class: 'nav-links' },
      NAV.map(n => el('a', { href: n.href, class: _here === n.href ? 'active' : '', 'data-en': n.en, 'data-zh': n.zh })));
    const toggle = el('button', { class: 'lang-toggle', id: 'lang-toggle', onclick: () => setLang(_lang === 'zh' ? 'en' : 'zh') });
    header.appendChild(el('div', { class: 'wrap' }, el('div', { class: 'nav' }, brand, links, toggle)));

    let footer = document.getElementById('site-footer');
    if (!footer) { footer = el('footer', { id: 'site-footer' }); document.body.appendChild(footer); }
    footer.innerHTML = '';
    footer.appendChild(el('div', { class: 'wrap' },
      el('div', null, el('strong', { text: 'Buddhist Stone Sutras in China 中國佛教石經' }),
        el('div', { class: 'small', html: 'A static EpiDoc-CN edition · proof of concept' })),
      el('div', { class: 'small', html: 'Images © Heidelberg Academy of Sciences · sutras.adw.uni-heidelberg.de' })));
    _updateChrome();
  }
  function _updateChrome() {
    document.querySelectorAll('.nav-links a').forEach(a => {
      const en = a.getAttribute('data-en'), zh = a.getAttribute('data-zh');
      if (en) a.textContent = T(en, zh);
    });
    const tg = document.getElementById('lang-toggle');
    if (tg) tg.textContent = _lang === 'zh' ? 'EN' : '中文';
  }

  /* ---------------- boot ---------------- */
  function ready(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  }
  ready(() => { document.documentElement.setAttribute('lang', _lang); document.body.setAttribute('data-lang', _lang); _buildChrome(); });

  window.SS = {
    DATA, IMAGE_BASE, imageURL,
    lang, setLang, T, onLang,
    DYN, GENRE, dynLabel, genreLabel, prettyVolume,
    fetchJSON, fetchText, el, esc, param, debounce,
    loadPlaces, siteLabel, ready
  };
})();
