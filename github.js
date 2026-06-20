/*
 * github.js — branch + pull-request write flow for the static EpiDoc-CN editor.
 *
 * Fixes the two real weaknesses of the epiwen fork base:
 *   (1) epiwen pushed straight to the target branch via the Contents API.
 *       Here every save opens a NEW branch (edit/<id>/<ts>), commits the one
 *       edited edition to it, and opens a PULL REQUEST against the base branch.
 *       Nothing is ever written directly to `main` — review is mandatory, and
 *       CI (.github/workflows/pr-validate.yml) gates the PR.
 *   (2) Auth is a FINE-GRAINED PAT scoped to this one repository with exactly
 *       "Contents: Read & write" + "Pull requests: Read & write" — not a classic
 *       full-`repo` token. It is kept in localStorage and sent only to
 *       api.github.com (which supports CORS, so the whole flow runs in-browser).
 *
 * NOTE on device-flow / GitHub-App SSO: GitHub's device-flow token endpoint
 * sends no CORS headers, so a backend-free static site cannot complete it. A
 * production deployment that wants App-based SSO needs a tiny serverless
 * token-exchange proxy (Cloudflare Worker / Netlify function). That is the
 * documented hardening step (doc/EDIT_WORKFLOW.md); the PAT path below is the
 * working, no-backend default.
 */
(function () {
  "use strict";

  var API = "https://api.github.com";
  var LS = {
    token: "ss_gh_token",
    owner: "ss_gh_owner",
    repo: "ss_gh_repo",
    base: "ss_gh_base",
    user: "ss_gh_user"
  };
  var DEFAULTS = { owner: "", repo: "stonesutras-epidoc", base: "main" };

  function getConfig() {
    return {
      owner: localStorage.getItem(LS.owner) || DEFAULTS.owner,
      repo: localStorage.getItem(LS.repo) || DEFAULTS.repo,
      base: localStorage.getItem(LS.base) || DEFAULTS.base
    };
  }
  function setConfig(c) {
    if (c.owner != null) localStorage.setItem(LS.owner, c.owner.trim());
    if (c.repo != null) localStorage.setItem(LS.repo, c.repo.trim());
    if (c.base != null) localStorage.setItem(LS.base, (c.base || "main").trim());
  }
  function getToken() { return localStorage.getItem(LS.token) || ""; }
  function setToken(t) {
    if (t) localStorage.setItem(LS.token, t.trim());
    else localStorage.removeItem(LS.token);
  }
  function getUser() { return localStorage.getItem(LS.user) || ""; }
  function configured() { var c = getConfig(); return !!(c.owner && c.repo); }
  function signOut() { setToken(null); localStorage.removeItem(LS.user); }

  function headers(extra) {
    var h = {
      "Authorization": "Bearer " + getToken(),
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    };
    return extra ? Object.assign(h, extra) : h;
  }

  // UTF-8 → base64 (handles CJK correctly).
  function b64(str) { return btoa(unescape(encodeURIComponent(str))); }

  function gh(url, opts) {
    return fetch(API + url, opts).then(function (r) {
      if (r.status === 204) return {};
      return r.json().then(function (j) {
        if (!r.ok) {
          var msg = (j && j.message) || ("HTTP " + r.status);
          if (j && j.errors && j.errors.length) {
            msg += " — " + j.errors.map(function (e) { return e.message || e.code; }).join("; ");
          }
          var err = new Error(msg); err.status = r.status; err.body = j;
          throw err;
        }
        return j;
      }, function () {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return {};
      });
    });
  }

  // Verify the stored token and remember the login. Resolves to the username.
  function verifyToken(token) {
    if (token) setToken(token);
    if (!getToken()) return Promise.reject(new Error("No token set."));
    return gh("/user", { headers: headers() }).then(function (u) {
      localStorage.setItem(LS.user, u.login);
      return u.login;
    });
  }

  // The whole edit→PR flow. opts = { path, content, id, summary, message }.
  // Resolves to { prUrl, prNumber, branch }.
  function proposeEdit(opts) {
    var c = getConfig();
    if (!c.owner || !c.repo) return Promise.reject(new Error("Set the GitHub owner/repository first (⚙)."));
    if (!getToken()) return Promise.reject(new Error("Connect a GitHub token first."));
    var path = String(opts.path || "").replace(/^\/+/, "");
    if (!path) return Promise.reject(new Error("No file path."));
    if (!opts.content) return Promise.reject(new Error("Nothing to commit."));

    var id = opts.id || path.split("/").pop().replace(/\.xml$/i, "");
    // Browser JS may use Date — only Workflow scripts are restricted.
    var ts = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    var branch = "edit/" + id.replace(/[^A-Za-z0-9._-]/g, "_") + "/" + ts;
    var repoBase = "/repos/" + c.owner + "/" + c.repo;
    var commitMsg = opts.message || ("Edit " + id + (opts.summary ? ": " + opts.summary : ""));
    var prBody =
      "Proposed edit to `" + path + "` via the EpiDoc-CN web editor.\n\n" +
      (opts.summary ? "**Summary:** " + opts.summary + "\n\n" : "") +
      "Automated checks (well-formedness, EpiDoc RNG, cross-references) run on this PR.";

    var baseSha, fileSha;
    // 1. base branch tip
    return gh(repoBase + "/git/ref/heads/" + encodeURIComponent(c.base), { headers: headers() })
      .then(function (ref) {
        baseSha = ref.object.sha;
        // 2. create the edit branch
        return gh(repoBase + "/git/refs", {
          method: "POST", headers: headers({ "Content-Type": "application/json" }),
          body: JSON.stringify({ ref: "refs/heads/" + branch, sha: baseSha })
        });
      })
      .then(function () {
        // 3. current file sha on the new branch (it inherits base content)
        return gh(repoBase + "/contents/" + path + "?ref=" + encodeURIComponent(branch), { headers: headers() })
          .then(function (f) { fileSha = f.sha; }, function () { fileSha = null; });
      })
      .then(function () {
        // 4. commit the edited edition to the branch
        var body = { message: commitMsg, content: b64(opts.content), branch: branch };
        if (fileSha) body.sha = fileSha;
        return gh(repoBase + "/contents/" + path, {
          method: "PUT", headers: headers({ "Content-Type": "application/json" }),
          body: JSON.stringify(body)
        });
      })
      .then(function () {
        // 5. open the pull request
        return gh(repoBase + "/pulls", {
          method: "POST", headers: headers({ "Content-Type": "application/json" }),
          body: JSON.stringify({ title: commitMsg, head: branch, base: c.base, body: prBody })
        });
      })
      .then(function (pr) {
        return { prUrl: pr.html_url, prNumber: pr.number, branch: branch };
      });
  }

  window.SSGitHub = {
    getConfig: getConfig, setConfig: setConfig,
    getToken: getToken, setToken: setToken, getUser: getUser,
    configured: configured, signOut: signOut,
    verifyToken: verifyToken, proposeEdit: proposeEdit
  };
})();
