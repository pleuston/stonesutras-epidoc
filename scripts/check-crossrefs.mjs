#!/usr/bin/env node
/*
 * check-crossrefs.mjs — cross-reference integrity gate for EpiDoc-CN editions.
 *
 * Validates the two cross-document link classes that actually occur in the
 * corpus (verified against data/workspace/*.xml):
 *
 *   1. Bibliography:  <bibl> … <ref target="#KEY"/>   → KEY must be an
 *      @xml:id in the bibliography index (data/biblio/index.json).
 *   2. Place:         <origPlace corresp="place-…"/>  (and any @corresp whose
 *      value starts with "place-") → must be an @xml:id in the gazetteer
 *      register (data/registers/places.xml).
 *
 * Deliberately NOT validated (would false-positive):
 *   - image refs  <ref target="CLS_1.jpg">      (no '#', a filename not a ref)
 *   - internal anchors  <certainty target="#prod-shu">, resp="#stonesutras",
 *     datingMethod="#gregorian-converted"        (same-doc / conventional ids)
 *   - taxonomy URIs  ref/key/form/class/period="sino:…"  (controlled vocab)
 *
 * The pure core checkCrossrefs() is import-reused by the browser editor so the
 * editor previews exactly what CI will assert. The CLI wrapper is the CI gate.
 *
 * Usage (CI):     node scripts/check-crossrefs.mjs data/workspace/CLS_1.xml [more.xml …]
 *        (audit): node scripts/check-crossrefs.mjs --all
 * Exit non-zero if any edition has an unresolved reference that is not on the
 * known-dangling allow-list (data/registers/known-dangling-refs.json).
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { checkCrossrefs, placeIdsFromRegister, biblioKeysFromIndex } from './crossref-core.mjs';

// ---- CLI -------------------------------------------------------------------
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const args = process.argv.slice(2);
  const all = args.includes('--all');
  const writeAllow = args.includes('--write-allowlist');
  let files = args.filter(a => !a.startsWith('--'));
  if (all || writeAllow) {
    const dir = path.join(root, 'data/workspace');
    files = readdirSync(dir).filter(f => f.endsWith('.xml')).map(f => path.join(dir, f));
  }
  if (!files.length) { console.log('check-crossrefs: no edition files to check — ok.'); process.exit(0); }

  const placeIds = placeIdsFromRegister(readFileSync(path.join(root, 'data/registers/places.xml'), 'utf8'));
  const biblioKeys = biblioKeysFromIndex(JSON.parse(readFileSync(path.join(root, 'data/biblio/index.json'), 'utf8')));
  const allowPath = path.join(root, 'data/registers/known-dangling-refs.json');
  const allowDangling = existsSync(allowPath) && !writeAllow
    ? new Set(JSON.parse(readFileSync(allowPath, 'utf8')).keys || [])
    : new Set();

  let bad = 0, warned = 0;
  const danglers = new Set(); // for --write-allowlist
  for (const f of files) {
    const xml = readFileSync(f, 'utf8');
    // when collecting the allow-list, treat NOTHING as allowed so all current
    // danglers surface and get recorded.
    const { errors, warnings } = checkCrossrefs(xml, { placeIds, biblioKeys, allowDangling });
    if (writeAllow) {
      for (const e of checkCrossrefs(xml, { placeIds, biblioKeys }).errors) danglers.add(e.value);
      continue;
    }
    const name = path.relative(root, f);
    if (errors.length) {
      bad++;
      console.error(`✗ ${name}`);
      for (const e of errors) console.error(`    [${e.type}] ${e.value} — ${e.detail}`);
    }
    warned += warnings.length;
  }

  if (writeAllow) {
    const out = { _comment: 'Cross-refs unresolved in the imported source corpus (typos/danglers). Locked in so CI stays green on existing data; any NEW unresolved ref in an edited edition fails the gate.', generated: 'check-crossrefs --write-allowlist', count: danglers.size, keys: [...danglers].sort() };
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
    process.exit(0);
  }

  if (warned) console.log(`(${warned} allow-listed dangling reference${warned > 1 ? 's' : ''} — not failing)`);
  if (bad) { console.error(`\ncheck-crossrefs: ${bad} edition(s) with unresolved references.`); process.exit(1); }
  console.log(`check-crossrefs: ${files.length} edition(s) ok.`);
}
