/*! tex-site | MIT License | https://github.com/ultronozm/tex-site */
(() => {
  "use strict";

  const origin = "https://giscus.app";
  const sessionKey = "giscus-session";

  function readOptions() {
    try {
      const config = JSON.parse(document.getElementById("tex-site-config")?.textContent);
      const options = config?.modules?.comments;
      if (!options || typeof options !== "object" || Array.isArray(options)) return null;
      const {
        repo, repoId, category, categoryId, transport = "script",
        mapping = "pathname", theme = "preferred_color_scheme", lang = "en",
        strict, reactionsEnabled, emitMetadata, inputPosition,
      } = options;
      const nonempty = value => typeof value === "string" && Boolean(value.trim());
      if (![repo, repoId, category, categoryId, theme, lang].every(nonempty) ||
          !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
          !["script", "iframe"].includes(transport) ||
          !["pathname", "url", "title", "og:title"].includes(mapping) ||
          ![strict, reactionsEnabled, emitMetadata].every(value => [undefined, "0", "1"].includes(value)) ||
          ![undefined, "top", "bottom"].includes(inputPosition) ||
          !/^[a-z]{2,3}(?:-[a-z0-9]+)*$/i.test(lang)) return null;
      return {transport, repo, repoId, category, categoryId, mapping, theme, lang,
        strict, reactionsEnabled, emitMetadata, inputPosition};
    } catch {
      return null;
    }
  }

  function useScript(discussion, options) {
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    const widget = document.createElement("div");
    widget.className = "giscus";
    discussion.append(status, widget);

    let client;
    discussion.addEventListener("toggle", () => {
      if (!discussion.open || client) return;
      // Let the client handle mapping, authentication, and iframe messages after opt-in.
      client = document.createElement("script");
      client.src = origin + "/client.js";
      client.crossOrigin = "anonymous";
      client.async = true;
      for (const [option, value] of Object.entries(options)) {
        if (value !== undefined) client.dataset[option] = value;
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

  function discussionTerm(page, mapping) {
    switch (mapping) {
      case "url": return page.href;
      case "title": return document.title;
      case "og:title":
        return document.querySelector("meta[property='og:title'], meta[name='title']")?.content ?? "";
      default: return page.pathname.slice(1).replace(/\.\w+$/, "") || "index";
    }
  }

  function useFrame(discussion, options) {
    const page = new URL(location.href);
    const returnedSession = page.searchParams.get("giscus");
    page.searchParams.delete("giscus");
    page.hash = "";
    let session = returnedSession || "";
    try {
      if (returnedSession) localStorage.setItem(sessionKey, JSON.stringify(returnedSession));
      const saved = JSON.parse(localStorage.getItem(sessionKey));
      if (!session && typeof saved === "string") session = saved;
    } catch {
      // The OAuth return can still be used when storage is disabled.
    }
    if (returnedSession) history.replaceState(history.state, "", page);

    const {
      repo, repoId, category, categoryId, theme, reactionsEnabled = "1",
      inputPosition = "bottom", strict = "0", emitMetadata, lang, mapping,
    } = options;
    let frame;
    function load() {
      const params = new URLSearchParams({
        repo, repoId, category, categoryId, theme, reactionsEnabled, inputPosition, strict,
        term: discussionTerm(page, mapping), session, origin: page.href, backLink: page.href,
      });
      if (emitMetadata === "1") params.set("emitMetadata", emitMetadata);
      frame.src = `${origin}/${lang}/widget?${params}`;
    }

    discussion.addEventListener("toggle", () => {
      if (!discussion.open || frame) return;
      frame = document.createElement("iframe");
      frame.title = "Comments";
      frame.allow = "clipboard-write";
      load();
      discussion.append(frame);
    });
    window.addEventListener("message", event => {
      if (event.origin !== origin || !frame || event.source !== frame.contentWindow) return;
      const message = event.data?.giscus;
      const height = Number(message?.resizeHeight);
      if (height > 0 && Number.isFinite(height)) frame.style.height = `${height}px`;
      if (session && (message?.signOut ||
          /Bad credentials|Invalid state value|State has expired/.test(message?.error))) {
        session = "";
        try { localStorage.removeItem(sessionKey); } catch {}
        load();
      }
    });
    if (returnedSession) discussion.open = true;
  }

  function init() {
    const options = readOptions();
    if (!options) return;
    const {transport, ...settings} = options;

    const discussion = document.createElement("details");
    discussion.className = "tex-site-discussion";
    const summary = document.createElement("summary");
    summary.append("Discussion");
    const host = document.createElement("span");
    host.textContent = " (GitHub Discussions via giscus.app)";
    summary.append(host);
    discussion.append(summary);
    if (transport === "iframe") useFrame(discussion, settings);
    else useScript(discussion, settings);
    document.body.append(discussion);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, {once: true});
  else init();
})();
