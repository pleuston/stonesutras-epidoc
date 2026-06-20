# Edit loop & CI (Plan 7 · Task A4)

How a correction travels from a reader's browser into the corpus, and what gates
it on the way. The whole loop is **static** — no server runs the editor; the
browser talks straight to the GitHub REST API, and GitHub Actions does the rest.

```
reader → editor.html → branch + commit + Pull Request → pr-validate.yml → human review → merge → main
         (in-browser)   (GitHub REST, in-browser)        (GitHub Actions)   (maintainer)
```

Nothing is ever written directly to `main`. Every edit is a reviewable PR, and a
PR cannot even be opened without the edition being well-formed and its
cross-references resolving (the editor disables the button otherwise).

---

## 1. The browser side

### `editor.html`
A standalone page (`editor.html?id=CLS_1`). It:

1. loads `data/workspace/<id>.xml` and shows it in a raw-XML text area;
2. **live-validates** as you type, using the *same* code CI runs —
   `scripts/crossref-core.mjs` is imported by both the editor and the CI gate, so
   the on-screen checklist is exactly what the PR will be judged on:
   - **Well-formed XML** — `DOMParser` (`application/xml`); a `<parsererror>`
     means the button stays disabled.
   - **Cross-references resolve** — `checkCrossrefs()` against the gazetteer
     (`data/registers/places.xml`) and the bibliography index
     (`data/biblio/index.json`), with the known-dangling allow-list
     (`data/registers/known-dangling-refs.json`) demoted to warnings.
   - **Edited** — diff vs. the loaded original.
3. opens a PR when you click **Propose edit**.

The reading page (`inscription.html`) carries a discreet "✎ Propose a
correction" link that deep-links here.

### `github.js` — branch + PR, fine-grained PAT
`window.SSGitHub.proposeEdit({path, content, id, summary})` runs the five-call
GitHub REST flow entirely in the browser (api.github.com sends CORS headers):

1. `GET /repos/:o/:r/git/ref/heads/:base` — read the base-branch tip.
2. `POST /repos/:o/:r/git/refs` — create `edit/<id>/<UTC-timestamp>`.
3. `GET …/contents/<path>?ref=<branch>` — the file's blob SHA on the new branch.
4. `PUT …/contents/<path>` — commit the edited edition to the branch.
5. `POST …/pulls` — open the PR against `base`.

It resolves to `{prUrl, prNumber, branch}`; the editor shows a "Review on
GitHub →" link.

---

## 2. Authentication — fine-grained PAT (the no-backend default)

A contributor pastes a **fine-grained personal access token** into the editor's
⚙ settings (stored in `localStorage`, sent only to api.github.com). Scope it as
narrowly as the task allows:

- **Repository access:** only this repository.
- **Permissions:** **Contents → Read & write** and **Pull requests → Read &
  write**. Nothing else.

`GET /user` verifies the token and remembers the login. The button to open a PR
stays disabled until the token verifies *and* the owner/repo are configured.

### Why not device-flow / "Sign in with GitHub"?
GitHub's OAuth **device-flow token endpoint sends no CORS headers**, so a
pure-static site (no backend) cannot exchange the device code for a token from
the browser — the request is blocked by the same-origin policy. The original
`epiwen` fork base also just stored a PAT; this is the honest, working option for
a backend-free deployment.

### Production hardening (when a backend is acceptable)
For board-facing production you'd want a **GitHub App** + a tiny serverless
**token-exchange proxy** (Cloudflare Worker / Netlify function / GitHub Pages is
static-only, so the proxy lives elsewhere): the browser does the OAuth
*authorize* redirect, the proxy holds the client secret and does the
*token-exchange* server-side, and the App's installation token is scoped per
repo with short expiry. That removes long-lived PATs from contributors' browsers
entirely. It is **out of scope for the POC** (it needs a server), but the
`github.js` REST flow above is unchanged — only the token source differs.

---

## 3. CI gates — `.github/workflows/pr-validate.yml`

Triggers on `pull_request` touching `data/workspace/**`. It diffs the PR against
its base and validates **only the editions the PR changed** — never the whole
corpus.

| Gate | Blocking? | Tool |
|---|---|---|
| Well-formed XML | **yes** | `xmllint --noout` |
| Cross-reference integrity | **yes** | `scripts/check-crossrefs.mjs` (changed files) |
| EpiDoc RNG | no (advisory) | `scripts/validate-epidoc.sh` → job summary |

### Why "only changed files", and why RNG is advisory
The corpus was imported from the legacy eXist data and carries pre-existing gaps
that **CI cannot fix without the source corpus, which is not in this repo**:

- **220 of 428 editions** do not satisfy *strict* EpiDoc RNG — a nested
  `<listBibl>` bibliography shape the schema rejects. (The CLS slice, incl.
  `CLS_1`, is clean; roughly half the wider corpus is not.) Blocking on RNG
  would red-line PRs for a structural debt the contributor didn't create, so RNG
  runs **advisory** — reported in the PR's job summary to guide cleanup, never
  failing the check. `validate-epidoc.sh` already tolerates the documented
  EDEp-Sino `listWit`/`witness` extension.
- **112 cross-references dangle** in the imported data (source-data typos).
  These are frozen into `data/registers/known-dangling-refs.json`, so they're
  warnings, not errors. Any **new** unresolved `<bibl>`/place ref in an edited
  edition still fails the blocking gate. Regenerate the allow-list (only when the
  source data is re-imported and the danglers genuinely change) with
  `node scripts/check-crossrefs.mjs --write-allowlist > data/registers/known-dangling-refs.json`.

Diffing against the PR base means a contributor is judged **only on the editions
they touched** — both gates pass on a clean edit even though the corpus at large
has open debt.

### Gates that are LOCAL-only (not in CI)
Two checks from the Plan 7 spec need a rebuild the CI can't do (the source corpus
and the index-build inputs aren't committed):

- **Idempotent export** (`export → git diff --exit-code`) — needs the source
  corpus (`~/repos/GitHub/sutras-data`). Run locally before importing changes.
- **Coverage gate** (char-index join-rate ≥ 0.90) — needs the index rebuild; the
  committed corpus currently sits at **0.609**, so it is tracked locally, not
  enforced in CI.

---

## 4. Deploy — `.github/workflows/deploy.yml`
Publishes the repo root to GitHub Pages on push to `main`. **Embargoed:** do not
enable Pages or make the repo public until the editorial board clears the licence
and embargo (see `README.md`). The workflow is inert until a remote exists *and*
Pages is turned on — both are deliberate human actions.

---

## 5. Try it locally
```sh
cd ~/repos/GitHub/stonesutras-epidoc
python3 -m http.server 8000
# open http://localhost:8000/editor.html?id=CLS_1
```
The live checklist works with no token. Opening a PR needs a configured
fine-grained PAT and a real remote (neither exists yet — POC is local-only).

Run the CI gates by hand on any edition:
```sh
xmllint --noout data/workspace/CLS_1.xml                      # well-formed
node scripts/check-crossrefs.mjs data/workspace/CLS_1.xml     # cross-refs
EPIDOC_RNG=schema/tei-epidoc.rng sh scripts/validate-epidoc.sh data/workspace/CLS_1.xml  # RNG (advisory)
```
