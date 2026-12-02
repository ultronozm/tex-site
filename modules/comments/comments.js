/*! tex-site | MIT License | https://github.com/ultronozm/tex-site */
(() => {
  "use strict";

  function readOptions() {
    try {
      const config = JSON.parse(document.getElementById("tex-site-config")?.textContent);
      const options = config?.modules?.comments;
      if (!options || typeof options !== "object" || Array.isArray(options)) return null;
      const {
        repo, repoId, category, categoryId,
        mapping = "pathname", theme = "preferred_color_scheme", lang = "en",
      } = options;
      const nonempty = value => typeof value === "string" && Boolean(value.trim());
      if (![repo, repoId, category, categoryId, theme, lang].every(nonempty) ||
          !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
          !["pathname", "url", "title", "og:title"].includes(mapping) ||
          !/^[a-z]{2,3}(?:-[a-z0-9]+)*$/i.test(lang)) return null;
      return {repo, "repo-id": repoId, category, "category-id": categoryId, mapping, theme, lang};
    } catch {
      return null;
    }
  }

  function init() {
    const options = readOptions();
    if (!options) return;

    const discussion = document.createElement("details");
    discussion.className = "tex-site-discussion";
    const summary = document.createElement("summary");
    summary.append("Discussion");
    const host = document.createElement("span");
    host.textContent = " (GitHub Discussions via giscus.app)";
    summary.append(host);
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    const widget = document.createElement("div");
    widget.className = "giscus";
    discussion.append(summary, status, widget);
    document.body.append(discussion);

    let client;
    discussion.addEventListener("toggle", () => {
      if (!discussion.open || client) return;
      // Let the client handle mapping, authentication, and iframe messages after opt-in.
      client = document.createElement("script");
      client.src = "https://giscus.app/client.js";
      client.crossOrigin = "anonymous";
      client.async = true;
      for (const [option, value] of Object.entries(options)) {
        client.setAttribute("data-" + option, value);
      }
      client.addEventListener("load", () => { status.textContent = ""; }, {once: true});
      client.addEventListener("error", () => {
        status.textContent = "Could not load the discussion. Close and reopen it to try again.";
        client.remove();
        client = null;
      }, {once: true});
      status.textContent = "Loading discussion…";
      discussion.append(client);
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, {once: true});
  else init();
})();
