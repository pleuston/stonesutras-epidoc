# POC build state — stonesutras-epidoc (Culaishan slice)

Proof of concept for the StoneSutras → static GitHub-editable EpiDoc-CN rebuild (Plan 7).
Cleared for **public release** (data licensed **CC BY-SA 4.0**, code MIT). Built against the
corpus mirror at `$SUTRAS_DATA` (defaults to `~/repos/GitHub/sutras-data`, not in this repo)
and (for A5) the live eXist at `localhost:8090`.

## Done & verified

| Step | Script | Result |
|---|---|---|
| **A0** scaffold | — | Forked structure + vendored edep_sino contract (`schema/tei-epidoc.rng`, `scripts/validate-epidoc.sh`, `data/taxonomy/*.xml`). |
| **A1** export | `scripts/export-cls.py` | `--site CLS --source <mirror> --data-pkg .` → **13/13 editions in `data/workspace/`, all pass the EpiDoc RNG**, idempotent (byte-identical re-runs), place register merged. Added `CLS` to `SITE_META`; seeded empty `data/registers/places.xml`. |
| **A1 de-risk** | (in `export-cls.py`) | **Fixed the importer's flattening** (`render_inline`/`build_edition_body`): `<g>` variant tokens now survive inline (51 across CLS), and `<app>/<lem>/<rdg>` apparatus is emitted as a **standoff `<div type="apparatus">`** (RNG-valid, lossless) instead of being flattened. This was the plan's "single hardest tension." |
| **A2** render | `scripts/render-edition.mjs` | All 13 → reading-view HTML in `data/fragments/CLS_*.{zh,en}.html`; `lb→.tei-lb`, `g[variant]→.tei-g.variant` (never normalised), apparatus + translation + vertical-RL. |
| **A3** char index | `scripts/build-char-index.mjs` | `data/{character-forward,character-reverse,char-coverage}.json`. Forward index **100%** (220 CLS entries, all with images → Characters page works fully). |
| **B1/B5** per-entry ICML | `scripts/print-indesign/tei2icml.mjs` | EpiDoc-CN edition → valid ICML story with named para/char styles; **7 components gated by a selection set** (header/figure/transcription/translation/apparatus/properties/references). CLS_1 full = 71 paragraphs, transcription-only = 20. Variant glyphs → `variant-glyph` style; sigle → `sigle`. |
| **B6/B7** TOC + selection | `data/volumes/culaishan.json`, `data/selections/culaishan-{full,transcriptions-only}.json` | Editable JSON TOC (ports stonepub `<book>`: front-matter / category / chapter(site) / inscription(id) / group / bibliography). Selection = sparse profile, defaults include-all, `scope:"all"` overrides. |
| **B8/B11** volume → ICML | `scripts/print-indesign/build-volume-icml.mjs` | Walk TOC × selection → `data/print/<vol>/<sel>/stories/*.icml` + `figures.manifest.json` + `book-order.manifest.json`. **Same TOC → 2 outputs**: full (16 stories, 13 figures, 41 biblio) vs transcriptions-only (15 stories, 0/0). Deterministic figure numbering; bibliography **recomputed from included refs only**; idempotent; all well-formed. |
| **CORPUS** export | `export-cls.py --all` | **526 inscriptions → 428 EpiDoc-CN editions** (all well-formed; **208/428 strict-RNG-valid** — the CLS slice is clean, but ~half the wider corpus carries a nested-`<listBibl>` shape strict EpiDoc RNG rejects; tracked as advisory, see A4), 40 places, idempotent. By-inscription site resolution (`@site` or longest id-prefix); 88 unsited (genuine data gaps), 98 authority-only. Fixed full-date parsing (`580-7-25`). |
| **CORPUS** render + search | `render-edition.mjs`, `build-search-index.mjs` | 815 reading fragments (**1,728 variant glyphs preserved**); search layer **meta 18 KB gz + full-text 456 KB gz** (84k 2-grams, ships static); FTS verified (般若 → 47 editions). |
| **BIBLIOGRAPHY** | `build-biblio-index.mjs` | 6,025 MODS → **5,962 records** (5,490 sigles) → `data/biblio/index.json` (336 KB gz). **Inscription refs 432/445 resolve to a real sigle** (were all dangling); 13 genuine typos flagged. First pass = sigle + basic author/year/title citation; the 8 by-genre formatters + golden-test vs eXist are the refinement. |
| **ARTICLES/ESSAYS** | `build-articles.mjs` | 262 `Publication/` → **256 articles** (157 article · 51 site-intro · 14 impressum · 13 conventions · 9 preface · 8 teaser · 4 intro), 228 bilingual → `data/articles/` + index + **445 HTML fragments** (web Research). Real `volumes.xml` → `data/articles/volumes.json` (15 volumes; **59/59 article refs resolve** — the 13-id drift tail reconciled via a `VOLUME_ID_ALIASES` map in the build, not by hand-editing output, so it stays regenerable). Each index record now carries `hasText` (≥1 rendered fragment) + `publish` (`hasText && !scaffold`); **216 publishable**, 40 filtered (22 no-prose + 18 unfilled-`XY`-template / `GA_LL` test scraps / 2018 listing artifacts / empty-title stubs). Idempotent: fragments byte-identical across re-runs (`md5 f02387a…`). |
| **AUTHORITY (MADS)** | `build-authority-index.mjs` | 4,311 MADS → **4,274 authorities** (3,595 personal + 679 corporate; 1,168 EN / 3,091 ZH names) → `data/authority/index.json` (100 KB gz). **biblio author links 4,030/4,166 (97%) resolve** to canonical names; 136 tail. Minimal name-index; full persons register deferred. |
| **WIRING** content → volume | `build-volume-icml.mjs` + `tei2icml.mjs` | Migrated data now feeds the print pipeline: front-matter nodes pull **real bilingual prose** from `data/articles/` (`Preface_LL`, `Site_CLS`); per-entry references + the recomputed back-matter bibliography resolve raw `<ref>` keys → **real sigles + full citations** from `data/biblio/index.json` (**culaishan 41/41 refs resolve**, sorted by sigle). Idempotent (byte-identical re-run); 33 ICML stories `xmllint`-clean. **Adversarially reviewed** (4-lens workflow): fixed entity-decode corruption (`&gt;`/`&#xAD;` were re-escaped to literal strings) + hardened the bibliography sort off ICU `localeCompare` → code-point (cross-machine byte-identity). |

## Content coverage now: inscriptions ✅ · bibliography ✅ · articles ✅ · authority ✅ — **full corpus data layer complete**; migrated content **wired into the volume builder** ✅

## Phase 2 — static site shell (DONE & verified)

The reader-facing static site over the CI-built artifacts above. **Dependency-free**: every page is plain HTML + `site.js` (shared chrome, en/zh i18n, fetch/DOM helpers) + `site.css` (Plan-6 *Direction A* tokens — gold `#a69933` + maroon `#6b1a2a`, serif headings, warm paper). No build step for the pages themselves; they fetch `./data/**` at runtime.

| Page | File | What it does |
|---|---|---|
| **Home** | `index.html` | Hero + live corpus stats (428 inscriptions · 35 sites · 523–1875 CE · 5,962 biblio · **216 essays** · 114 glyphs) + section cards + featured inscriptions. |
| **Browse / catalogue** | `browse.html` | Faceted list over `data/search/meta.json` (site / dynasty / genre / support-type). |
| **Reading view** | `inscription.html?id=` | EpiDoc fragment + metadata: era + CE date, dynasty, genre, dimensions, donor/scribe, characters. Vertical-RL carved text; variant glyphs flagged. |
| **Search** | `search.html` | 2-gram full-text over `data/search/fulltext` + metadata. |
| **Characters** | `characters.html` | Glyph grid + detail (occurrences + images) over `character-forward.json`. |
| **Research** | `research.html` | Essays grouped by `volumes.json` (15 volumes) + an "Other / unassigned" front-matter bucket; lists **only `publish` records** (216). |
| **Single essay** | `article.html?id=` | Bilingual prose fragment; volume badge via shared `SS.prettyVolume`. |
| **Bibliography** | `bibliography.html` | 5,962-record reference library (sigle + citation). |
| **Map** | `map.html` | Leaflet (unpkg CDN) with an offline fallback site-list; counts per site. |
| **Gazetteer** | `gazetteer.html` | Classified place register w/ coordinates. |
| **Names** | `authors.html` | MADS authority name index. |

**Verification (this pass, via the preview server's runtime crawl):**
- **All 11 pages render with zero `console.error` and no stuck spinners** (the strict-crawl contract ported from the eXist cypress suite).
- **i18n en↔zh** follows the toggle on both chrome *and* content (`SS.onLang`): nav, lang button, date labels (`570 CE` ↔ `西元570年`), dimensions (`cm` ↔ `厘米`) all switch; no raw-English leakage in zh mode.
- **research.html** lists 216 publishable essays — no dead links, no placeholder junk; all 13 previously-drifted volume essays now appear in their volumes.
- **Dated range = 523–1875 CE** (dynastically-dated only; modern survey plaques 1929/1930/1948/2001 carry no dynasty and are excluded).
- Year display strips the EpiDoc ISO zero-pad for humans (`0570`→`570`) without touching the underlying `@when`.

**Known data limitations (not bugs — documented for the editorial board):**
- **Thin / abbreviated fragments.** Some bilingual essays are short or one-sided (e.g. `BiFei` zh ≈ 534 chars; a handful are EN-only or ZH-only — `article.html` shows an "only available in …" note). The renderer keeps `<head>`/`<p>` only, so list/table-heavy front matter (some `Conventions_*`, cave-section intros) renders heading-light but is **kept** (real content) — distinct from the 40 filtered stubs.
- **Unresolved cross-refs** inside essay prose (footnote/figure pointers) are not yet rewired in the web fragments — a `build-articles.mjs` refinement, tracked below.
- **Images are external.** No binaries in-repo; `inscription.html`/`characters.html` point at `https://sutras.adw.uni-heidelberg.de/images/` (same as the ODD). Offline → broken thumbnails, text intact.
- 88 unsited inscriptions, 13 biblio typos, 136 unresolved author links — genuine upstream-data tails, surfaced not hidden.

## CI / deploy + edit loop (Plan 7 A4 — DONE)

The pages are static and need **no server** — any static host works. **Governance: stays in the private fork — no public remote/Pages until the board clears licence + embargo.**

**Git:** the repo is **git-initialised** (`main`, no remote) with an initial commit covering all 2,088 files (`data/**` committed as payload; `__pycache__`/`*.pyc`/`.DS_Store`/`node_modules` gitignored).

**Deploy half:** `.github/workflows/deploy.yml` (static Pages deploy — uploads the repo root, triggers on push to `main` + manual `workflow_dispatch`; inert until a remote exists *and* Pages is enabled), `.nojekyll`, `README.md` (local-serve + two deploy paths).

**Edit-loop + CI-validate half** (`doc/EDIT_WORKFLOW.md` is the reference):
- **`editor.html`** — standalone EpiDoc editor (`?id=CLS_1`): loads the edition, raw-XML edit area with **live checks** (well-formedness via `DOMParser`; cross-references via the *shared* `scripts/crossref-core.mjs` core that CI also runs), diff vs. original, and a "Propose edit" button **gated** on connected + well-formed + no-crossref-errors + changed. Reading pages (`inscription.html`) carry a discreet "✎ Propose a correction" deep-link.
- **`github.js`** — `window.SSGitHub.proposeEdit()` runs the in-browser **branch → commit → PR** flow (5 REST calls); nothing writes to `main`. Auth = **fine-grained PAT** (Contents + Pull-requests R/W, this repo only), stored in `localStorage`, sent only to api.github.com. (Device-flow is CORS-blocked for backend-free static sites; a GitHub-App + serverless token-proxy is the documented production-hardening path.)
- **`.github/workflows/pr-validate.yml`** — on `pull_request` touching `data/workspace/**`, diffs against the PR base and validates **only changed editions**: **well-formedness** (`xmllint`) and **cross-reference integrity** (`check-crossrefs.mjs`) are **blocking**; **EpiDoc RNG** (`validate-epidoc.sh`) is **advisory** (reported in the job summary, never blocks — 220/428 editions predate strict RNG conformance, so blocking would red-line PRs for inherited debt).
- **Allow-list** `data/registers/known-dangling-refs.json` (14 keys) freezes the 112 pre-existing dangling refs as warnings, so a **new** unresolved ref still fails the gate. Two Plan-7 gates stay **local-only** (CI can't rebuild without the source corpus): idempotent-export (`export → git diff --exit-code`) and the char-coverage gate (≥0.90; corpus currently 0.609).
- **Verified** (preview server, `editor.html?id=CLS_1`): clean load + zero console errors; live checklist flips correctly for malformed XML / a new dangling ref / a clean edit; the PR button enables only on a clean connected edit and shows the right blocked-reason otherwise; `proposeEdit` refuses without a real token even if the UI gate is bypassed; settings modal renders the 4 fields + masked token input. CI gates re-run headless: CLS_1 ok, full-corpus 428 ok with allow-list, a **new** dangling ref → exit 1; both workflow YAMLs parse.

## Still to build (refinements + UI phases)
- **Bibliography by-genre formatters** (8 genres) + golden-test vs eXist; full MADS persons register + inscription persName cross-linking.
- Apply the same entity-decode fix to `editionToStory`'s translation/apparatus text extraction (currently only `articleToStory` is hardened); re-do the article-migration figure-caption fidelity (figure `<head>`s currently render as headings — a `build-articles.mjs` concern, not the wiring).
- Reconcile the small tails: ~~13 `volumes.xml` article refs~~ (**done** — 59/59) · 13 biblio typos · 88 unsited inscriptions · 136 unresolved author links.
- **Phase 2 static site shell — DONE** (11 pages, zero-error crawl, en/zh verified). **A4 edit-loop + CI — DONE** (editor + branch/PR client + `pr-validate.yml`, see the CI/deploy section). **Phase 4** remains: full print (IDML template + 13-component ICML).
- Web-fragment refinement (`build-articles.mjs`): rewire essay-internal footnote/figure cross-refs; figure `<head>`s currently render as headings.

## Key findings (refine the plan)

1. **Variant/apparatus survival works and validates** — the central Track-A risk is retired on the densest real file (CLS_1: 98 chars, 28 glyphs, 3 apparatus entries, RNG-clean).
2. **The catalog-grid ↔ transcription positional join is ~61%, not ~86%.** The de-risk's "has-a-transcription-doc" measure (0.86) overstated the *positional* alignment: columns/rows stop matching 1:1 once `<supplied>`/variants/Taishō-`<lb>` milestones interleave. Per-source ranges 0–100%. The **forward index (char→occurrences+images) is 100%** — the back-link is the enhancement, and it **degrades visibly (`matched:false`), never mislinks**. Lifting it = sequence-align per column (LCS over grid-vs-edition runs). Gate floor set to the measured baseline (0.55) guarding regression + zero-mislink.
3. **Data bug:** `characters_table.xml` has `CLS_9.4` entries but no `CLS_9.4` catalog/edition (only 9.1/9.2/9.3) → 4 `no-edition` loci. Worth flagging upstream.

## How to re-run
```sh
cd stonesutras-epidoc
export SUTRAS_DATA=~/repos/GitHub/sutras-data   # corpus mirror (not in this repo)
# CLS slice (de-risk):
python3 scripts/export-cls.py --site CLS --source "$SUTRAS_DATA" --data-pkg .
for f in data/workspace/CLS_*.xml; do RNG=schema/tei-epidoc.rng bash scripts/validate-epidoc.sh "$f"; done
# Full data layer (regenerates everything under data/** the pages fetch):
python3 scripts/export-cls.py --all --source "$SUTRAS_DATA" --data-pkg .
node scripts/render-edition.mjs        # reading fragments
node scripts/build-search-index.mjs    # meta + 2-gram full-text
node scripts/build-char-index.mjs      # glyph forward/reverse/coverage
node scripts/build-biblio-index.mjs    # 5,962 MODS records + sigles
node scripts/build-articles.mjs        # 256 essays, hasText+publish flags, volumes.json
node scripts/build-authority-index.mjs # MADS name index
# Then serve the repo root statically and open index.html — the pages fetch ./data/** at runtime.
```

## Next (not yet built)
- **A5** render-diff vs eXist — needs the container up at `localhost:8090` (`GET /api/parts/docs%2FCulaishan%2FCLS_1.xml/json?odd=stonesutras.odd&view=single&xpath=//text/body/div[@xml:lang='lzh']`); assert column order + every variant token flagged.
- ~~**A4** GitHub edit-loop + CI files~~ — **DONE** (fine-grained-PAT branch+PR, not device-flow; `pr-validate.yml` runs the well-formed + crossref gates; idempotency + coverage stay local-only). See the CI/deploy section + `doc/EDIT_WORKFLOW.md`.
- **Track B** InDesign ICML crosswalk — port `modsHTML` citation/sigle logic, emit `CLS_1.icml` + `STYLE_CONTRACT.md`.
