# Buddhist Stone Sutras in China 中國佛教石經 — static EpiDoc-CN edition

A fully static, GitHub-editable digital edition of Buddhist sutras carved into the
cliffs, steles and cave walls of medieval China. This is a **proof-of-concept rebuild**
of the original eXist-db / TEI-Publisher application as a dependency-free static site
(EpiDoc-CN profile), plus an Adobe InDesign (ICML) print crosswalk.

> **Status: public proof-of-concept.** Cleared for public release by the project. This is
> a technical proof of concept, **not** the canonical edition: readings, translations and
> metadata are migrated from the source corpus and may still contain conversion artefacts.
> Code is MIT-licensed; the corpus data is **CC BY-SA 4.0** — see [Licence](#licence).

## What's here

| Path | Contents |
|---|---|
| `*.html` | The 11 site pages (home, browse, inscription, search, characters, research, article, bibliography, map, gazetteer, authors). |
| `editor.html` | In-browser EpiDoc editor: load an edition, live-validate, open a correction PR. See **Edit & contribute** below. |
| `github.js` | The branch → commit → pull-request write flow (fine-grained PAT, all client-side). |
| `site.js` | Shared chrome: en/zh i18n, design tokens, helpers, data fetch. No build step, no framework. |
| `site.css` | Plan-6 "Direction A" design tokens (gold + maroon, serif headings, warm paper). |
| `data/` | **The deployable payload** — CI-built artifacts the pages `fetch()` at runtime: EpiDoc-CN editions (`workspace/`), rendered reading fragments (`fragments/`), search/biblio/articles/authority indexes, character index, registers, and the InDesign `print/` ICML stories. Committed on purpose. |
| `scripts/` | Build scripts (Node + Python) that regenerate everything under `data/` from the source corpus mirror. |
| `schema/` | `tei-epidoc.rng` — the EpiDoc-CN validation schema. |
| `doc/POC_STATE.md` | Current state, verification results, known data limitations, re-run instructions. |

Images are **not** in this repo; the pages load them from the production host
`https://sutras.adw.uni-heidelberg.de/images/`.

## Run locally

The pages use `fetch()`, so they need to be served over HTTP (opening `index.html`
via `file://` will not work). Any static server will do:

```sh
cd stonesutras-epidoc
python3 -m http.server 8000      # or:  npx serve .
# then open http://localhost:8000/
```

## Edit & contribute

A reader can correct an edition without a local checkout. Every reading page has a
discreet **"✎ Propose a correction"** link to `editor.html?id=<id>`, which:

1. loads the EpiDoc-CN edition into a raw-XML editor;
2. **live-validates** as you type — well-formedness and cross-reference integrity,
   using the *same* code the CI runs (`scripts/crossref-core.mjs`), so what you see is
   what the pull request will be judged on;
3. opens a **pull request** (a new `edit/<id>/<timestamp>` branch → commit → PR) once
   you connect a GitHub token. Nothing is ever written directly to `main`.

Authentication is a **fine-grained personal access token** scoped to this repository
(Contents + Pull requests, read & write); it lives only in your browser. CI then gates
the PR — well-formedness and cross-references **block**, EpiDoc RNG is **advisory**. The
full loop, the token setup, and the production-hardening path (GitHub App + token proxy)
are documented in **`doc/EDIT_WORKFLOW.md`**.

## Deploy

The site is 100% static — `data/**` is pre-built and committed, so there is **no build
step at deploy time**. Two ways to publish:

**A. GitHub Actions (recommended; workflow already included)**
1. Push this repo to GitHub.
2. Settings → Pages → **Source: GitHub Actions**.
3. `.github/workflows/deploy.yml` publishes the repository root on every push to
   `main` (or run it manually from the Actions tab).

**B. Deploy from a branch (no Actions)**
Settings → Pages → Source: **Deploy from a branch** → `main` / `/ (root)`.
The included `.nojekyll` file ensures Pages serves the files as-is.

**Any other static host** (Netlify, Vercel, S3, a plain web server) works too: serve the
repository root as the document root. Paths are relative, so it also works from a
sub-path such as `username.github.io/stonesutras-epidoc/`.

## Rebuild the data

`data/**` is regenerated from the corpus mirror at `$SUTRAS_DATA` (defaults to
`~/repos/GitHub/sutras-data`; not in this repo). The full re-run sequence is documented
in `doc/POC_STATE.md`. The build is idempotent — re-running produces byte-identical output.

## Licence

- **Code** (HTML, JS, CSS, build scripts) — [MIT](LICENSE).
- **Corpus data** — everything under `data/` (EpiDoc-CN editions, rendered fragments,
  search/biblio/articles/authority indexes, registers, and the InDesign `print/` ICML
  stories) is licensed **Creative Commons Attribution-ShareAlike 4.0 International
  (CC BY-SA 4.0)**; see [`data/LICENSE`](data/LICENSE). Attribute the *“中國佛教石經
  Buddhist Stone Sutras in China project”* and share adaptations under the same licence.

Inscription **photographs are not part of this repository** and are **not** covered by
these licences; the pages load them from the production host and they remain © their
respective rights-holders.
