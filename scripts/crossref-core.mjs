/*
 * crossref-core.mjs — pure cross-reference validation, no Node builtins.
 *
 * Shared by the CI gate (scripts/check-crossrefs.mjs) and the browser editor
 * (editor.html) so the editor previews EXACTLY what CI will assert. Keep this
 * file free of any `node:` imports or DOM APIs — string in, result out.
 *
 * The two cross-document link classes that actually occur in the corpus:
 *   1. Bibliography:  <bibl> … <ref target="#KEY"/>   → KEY ∈ biblio index ids
 *   2. Place:         @corresp="place-…"               → ∈ gazetteer xml:ids
 * Image refs (<ref target="x.jpg">), internal anchors (<certainty target=…>)
 * and taxonomy URIs (ref/key="sino:…") are intentionally not validated.
 */

export function placeIdsFromRegister(xml) {
  return new Set([...String(xml).matchAll(/xml:id="(place-[^"]+)"/g)].map(m => m[1]));
}

export function biblioKeysFromIndex(obj) {
  return new Set(Object.keys(obj || {}));
}

// Validate one edition's cross-references.
// returns { errors: [{type,value,detail}], warnings: [{...}] }
export function checkCrossrefs(xml, { placeIds, biblioKeys, allowDangling } = {}) {
  const X = String(xml);
  const errors = [], warnings = [];
  const bib = biblioKeys || new Set();
  const places = placeIds || new Set();
  const allow = allowDangling || new Set();

  // 1. bibliography: <bibl …> [ws] <ref … target="#KEY" …>
  for (const m of X.matchAll(/<bibl\b[^>]*>\s*<ref\b[^>]*\btarget="#([^"]+)"/g)) {
    const key = m[1];
    if (bib.has(key)) continue;
    if (allow.has(key)) warnings.push({ type: 'biblio', value: key, detail: 'known dangling reference (allow-listed)' });
    else errors.push({ type: 'biblio', value: key, detail: 'no bibliography entry has this @xml:id' });
  }

  // 2. place: any @corresp="place-…"
  for (const m of X.matchAll(/\bcorresp="(place-[^"]+)"/g)) {
    const pid = m[1];
    if (places.has(pid)) continue;
    if (allow.has(pid)) warnings.push({ type: 'place', value: pid, detail: 'known dangling place (allow-listed)' });
    else errors.push({ type: 'place', value: pid, detail: 'no place in the gazetteer register has this @xml:id' });
  }

  return { errors, warnings };
}
