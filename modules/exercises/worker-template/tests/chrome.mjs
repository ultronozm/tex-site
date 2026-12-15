import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setTimeout as wait} from "node:timers/promises";

export async function until(check, message, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await wait(50);
  }
  assert.fail(message);
}

// DevTools pipes and request interception also work without loopback sockets.
export async function chrome(t, route) {
  const executable = process.env.CHROME_BIN || (process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "google-chrome");
  const profile = await mkdtemp(join(tmpdir(), "tex-site-chrome-"));
  const singleProcess = process.env.CHROME_SINGLE_PROCESS === "1"
    ? ["--single-process", "--in-process-gpu", "--no-zygote"] : [];
  const child = spawn(executable, [
    "--headless", "--no-sandbox", "--disable-gpu", "--no-first-run",
    "--disable-background-networking", "--no-default-browser-check",
    "--remote-debugging-pipe", "--user-data-dir=" + profile, ...singleProcess, "about:blank",
  ], {stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"]});
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr = (stderr + chunk).slice(-6000); });
  t.after(async () => {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, "exit");
      child.kill();
      await stopped;
    }
    await rm(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
  });

  let nextId = 0;
  let incoming = "";
  let failure;
  const pending = new Map();
  const events = new Map();
  function fail(error) {
    failure = error;
    for (const {reject} of pending.values()) reject(error);
    pending.clear();
  }
  child.on("error", fail);
  child.on("exit", (code, signal) => fail(new Error(`Chrome exited (${code ?? signal})\n${stderr}`)));
  child.stdio[3].on("error", fail);
  child.stdio[4].setEncoding("utf8").on("data", chunk => {
    incoming += chunk;
    let end;
    while ((end = incoming.indexOf("\0")) >= 0) {
      const message = JSON.parse(incoming.slice(0, end));
      incoming = incoming.slice(end + 1);
      const call = pending.get(message.id);
      if (call) {
        pending.delete(message.id);
        if (message.error) call.reject(new Error(`${call.method}: ${message.error.message}`));
        else call.resolve(message.result);
      } else {
        events.get(message.sessionId)?.get(message.method)?.(message.params);
      }
    }
  });
  const send = (method, params = {}, sessionId) => {
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, {method, resolve, reject});
      child.stdio[3].write(JSON.stringify({id, method, params, sessionId}) + "\0");
    });
  };
  async function attach(targetId) {
    const {sessionId} = await send("Target.attachToTarget", {targetId, flatten: true});
    const call = (method, params) => send(method, params, sessionId);
    const handlers = new Map();
    events.set(sessionId, handlers);
    const evaluate = async expression => {
      const result = await call("Runtime.evaluate", {expression, awaitPromise: true, returnByValue: true});
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || expression);
      return result.result.value;
    };
    const element = selector => `document.querySelector(${JSON.stringify(selector)})`;
    await call("Page.enable");
    await call("Runtime.enable");
    const errors = [];
    handlers.set("Runtime.exceptionThrown", ({exceptionDetails}) =>
      errors.push(exceptionDetails.exception?.description || exceptionDetails.text));
    // An open dialog blocks Runtime.evaluate, so a test that does not
    // replace the dialog function would hang.  Dismiss it and record it.
    handlers.set("Page.javascriptDialogOpening", ({type, message}) => {
      errors.push(`Unexpected ${type} dialog: ${message}`);
      call("Page.handleJavaScriptDialog", {accept: false}).catch(() => {});
    });
    handlers.set("Fetch.requestPaused", async ({requestId, request}) => {
      try {
        const response = await route(request);
        await call("Fetch.fulfillRequest", {
          requestId,
          responseCode: response.status,
          responseHeaders: [...response.headers].map(([name, value]) => ({name, value})),
          body: Buffer.from(await response.arrayBuffer()).toString("base64"),
        });
      } catch (error) {
        errors.push(error.message);
        await call("Fetch.failRequest", {requestId, errorReason: "Failed"}).catch(() => {});
      }
    });
    await call("Fetch.enable");
    return {
      evaluate, errors,
      async init(source) {
        await call("Page.addScriptToEvaluateOnNewDocument", {source});
      },
      click: selector => evaluate(element(selector) + ".click()"),
      async press(key) {
        for (const type of ["keyDown", "keyUp"]) {
          await call("Input.dispatchKeyEvent", {type, key, code: key});
        }
      },
      async clickTrusted(selector) {
        const {x, y} = await evaluate(`(() => {
          const node = ${element(selector)};
          node.scrollIntoView({block: "center"});
          const box = node.getBoundingClientRect();
          return {x: box.x + box.width / 2, y: box.y + box.height / 2};
        })()`);
        for (const type of ["mousePressed", "mouseReleased"]) {
          await call("Input.dispatchMouseEvent", {type, x, y, button: "left", clickCount: 1});
        }
      },
      button: text => evaluate(`[...document.querySelectorAll("button")].find(button => button.textContent === ${JSON.stringify(text)}).click()`),
      text: selector => evaluate(element(selector) + "?.textContent.trim()"),
      async accessibleName(selector) {
        const {root} = await call("DOM.getDocument");
        const {nodeId} = await call("DOM.querySelector", {nodeId: root.nodeId, selector});
        const {nodes} = await call("Accessibility.getPartialAXTree", {nodeId, fetchRelatives: false});
        return nodes[0]?.name?.value;
      },
      stored: key => evaluate(`localStorage.getItem(${JSON.stringify(key)})`),
      async fill(selector, value) {
        await evaluate(`{
          const input = ${element(selector)};
          input.value = ${JSON.stringify(value)};
          input.dispatchEvent(new Event("input", {bubbles: true}));
        }`);
      },
      async go(url, selector) {
        const fresh = new Promise(resolve => handlers.set("Page.loadEventFired", resolve));
        await call("Page.navigate", {url});
        await fresh;
        await until(() => evaluate(`Boolean(${element(selector)})`), "Page did not render " + url);
      },
    };
  }
  const {targetInfos} = await send("Target.getTargets");
  const browser = await attach(targetInfos.find(target => target.type === "page").targetId);
  browser.newTab = async () => {
    const {targetId} = await send("Target.createTarget", {url: "about:blank"});
    return attach(targetId);
  };
  return browser;
}
