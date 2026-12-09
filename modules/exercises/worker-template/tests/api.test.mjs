import assert from "node:assert/strict";
import {test} from "node:test";
import {gunzipSync} from "node:zlib";
import {startSync} from "../../sync.js";
import worker from "../progress-sync.js";

const id = "ab".repeat(32);
const path = "/v1/" + id;
const origin = "https://example.com";
const ttl = 365 * 86400;
const refreshAfter = 7 * 86400 * 1000;
const maxBytes = 256 * 1024;

function api() {
  const records = new Map();
  const writes = [];
  const SYNC = {
    async get(key) { return records.get(key)?.value ?? null; },
    async getWithMetadata(key) { return records.get(key) ?? {value: null, metadata: null}; },
    async put(key, value, options) {
      writes.push([key, options]);
      records.set(key, {value, metadata: options.metadata});
    },
    async delete(key) { records.delete(key); },
  };
  const send = (method, {url = path, body, headers = {Origin: origin}} = {}) =>
    worker.fetch(new Request("https://worker.test" + url, {method, headers, body, duplex: "half"}), {SYNC});
  return {send, writes, records};
}

test("PUT sets expiration, an immediate GET does not write, and DELETE removes the record", async t => {
  const now = 1_800_000_000_000;
  t.mock.method(Date, "now", () => now);
  const {send, writes, records} = api();
  assert.equal((await send("GET")).status, 404);
  assert.deepEqual(writes, []);
  assert.equal((await send("PUT", {body: "ciphertext"})).status, 200);
  const response = await send("GET", {url: "/v1/" + id.toUpperCase()});
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {ciphertext: "ciphertext"});
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(writes, [[id, {expirationTtl: ttl, metadata: {writtenAt: now}}]]);
  assert.equal((await send("DELETE")).status, 200);
  assert.equal(records.has(id), false);
  assert.equal((await send("GET")).status, 404);
});

test("GET refreshes expiration for missing metadata and at the seven-day threshold", async t => {
  let now = 1_800_000_000_000;
  t.mock.method(Date, "now", () => now);
  const {send, writes, records} = api();
  records.set(id, {value: "ciphertext", metadata: null});

  const first = await send("GET");
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), {ciphertext: "ciphertext"});
  assert.deepEqual(writes, [[id, {expirationTtl: ttl, metadata: {writtenAt: now}}]]);
  const etag = first.headers.get("ETag");
  assert.ok(etag);

  now += refreshAfter - 1;
  assert.equal((await send("GET")).headers.get("ETag"), etag);
  assert.equal(writes.length, 1);

  now += 1;
  const refreshed = await send("GET");
  assert.equal(refreshed.status, 200);
  assert.deepEqual(await refreshed.json(), {ciphertext: "ciphertext"});
  assert.equal(refreshed.headers.get("ETag"), etag);
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1], [id, {expirationTtl: ttl, metadata: {writtenAt: now}}]);
});

test("CORS and preflight accept only the three site origins", async () => {
  const {send} = api();
  for (const allowed of [origin, "http://localhost:8000", "http://[::1]:8000"]) {
    const headers = {Origin: allowed};
    const response = await send("OPTIONS", {headers: {
      ...headers, "Access-Control-Request-Method": "PUT", "Access-Control-Request-Headers": "If-Match",
    }});
    assert.equal(response.status, 204);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), allowed);
    assert.match(response.headers.get("Access-Control-Allow-Methods"), /GET, PUT, DELETE/);
    assert.match(response.headers.get("Access-Control-Allow-Headers"), /If-Match/);
    assert.equal(response.headers.get("Access-Control-Allow-Credentials"), null);
    const missing = await send("GET", {headers});
    assert.equal(missing.headers.get("Access-Control-Allow-Origin"), allowed);
    assert.equal(missing.headers.get("Vary"), "Origin");
  }
  for (const method of ["OPTIONS", "GET", "PUT", "DELETE"]) {
    const blocked = await send(method, {headers: {Origin: "https://example.com.example"}});
    assert.equal(blocked.status, 403);
    assert.equal(blocked.headers.get("Access-Control-Allow-Origin"), null);
  }
});

test("rejects other paths, methods and bodies above the byte limit", async () => {
  const {send, writes} = api();
  for (const url of ["/", "/v2/" + id, "/V1/" + id, path + "/", path + "a", "/v1/" + "x".repeat(64)]) {
    assert.equal((await send("GET", {url})).status, 404);
  }
  for (const method of ["POST", "PATCH", "HEAD"]) {
    assert.equal((await send(method)).status, 405);
  }
  assert.equal((await send("PUT", {body: "x", headers: {"Content-Length": maxBytes + 1}})).status, 413);
  assert.equal((await send("PUT", {body: ""})).status, 400);
  assert.equal((await send("PUT", {body: new Uint8Array([255])})).status, 400);
  const bytes = new TextEncoder().encode("é".repeat(maxBytes / 2 + 1));
  for (const size of [maxBytes + 1, maxBytes]) {
    const body = new ReadableStream({start(controller) {
      controller.enqueue(bytes.subarray(0, 3));
      controller.enqueue(bytes.subarray(3, size));
      controller.close();
    }});
    assert.equal((await send("PUT", {body})).status, size > maxBytes ? 413 : 200);
  }
  assert.equal(writes.length, 1);
});

test("conditional writes avoid overwriting a changed or deleted record", async () => {
  const {send} = api();
  const create = {body: "ciphertext", headers: {Origin: origin, "If-None-Match": "*"}};
  assert.equal((await send("PUT", create)).status, 200);
  assert.equal((await send("PUT", create)).status, 412);
  const previous = (await send("GET")).headers.get("ETag");
  assert.ok(previous);
  const update = {body: "new ciphertext", headers: {Origin: origin, "If-Match": previous}};
  assert.equal((await send("PUT", update)).status, 200);
  assert.equal((await send("PUT", update)).status, 412);
  await send("DELETE");
  assert.equal((await send("PUT", update)).status, 412);
  assert.equal((await send("GET")).status, 404);
});

const code = "alpha bravo charlie delta echo foxtrot";
const codeKey = "grh-workbook:sync-code";
const attemptKey = "grh-workbook:sync-attempt";
const backupKey = "grh-workbook:sync-backup:replaced";
const stampPrefix = "grh-workbook:sync-timestamp:";
const solution = "grh-workbook:solution:problem";
const mark = "grh-workbook:done:other-problem";
const endpoint = "https://worker.test";

function client(t, fetchResponse, entries = []) {
  const values = new Map([[codeKey, code], ...entries]);
  const storage = {
    get length() { return values.size; },
    key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  const controls = Object.fromEntries(
    ["setup", "create", "form", "connected", "code", "copy", "stop", "delete", "status"]
      .map(name => [`[data-sync-${name}]`, new EventTarget()]),
  );
  controls["[data-sync-form]"].elements = {code: {}, submitCode: {}};
  const stop = controls["[data-sync-stop]"];
  let syncNow;
  stop.before = button => { syncNow = button; };
  let finish;
  Object.defineProperty(stop, "disabled", {
    set(disabled) { if (!disabled) finish?.(); },
  });
  const ui = Object.assign(new EventTarget(), {querySelector: selector => controls[selector]});
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), {
    createElement: () => Object.assign(new EventTarget(), {dataset: {}}),
  });
  Object.assign(globalThis, {window, document});
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  const fetch = t.mock.method(globalThis, "fetch", fetchResponse);
  t.mock.timers.enable({apis: ["setTimeout", "setInterval", "Date"], now: Date.now()});
  startSync({
    namespace: "grh-workbook:", endpoint, storage, stampPrefix, backupKey, optionalPrefixes: {},
    isProgressKey: key => key === solution || key === mark,
    refresh() {},
    panel: {querySelector: () => ui},
  });
  let started = false;
  return {
    fetch,
    storage,
    status: controls["[data-sync-status]"],
    async advance(ms) {
      const settled = new Promise(resolve => { finish = resolve; });
      if (!started) {
        started = true;
        syncNow.dispatchEvent(new Event("click"));
      }
      t.mock.timers.tick(ms);
      await settled;
    },
  };
}

async function cloud() {
  const {send, records, writes} = api();
  const digest = await crypto.subtle.digest("SHA-256", Buffer.from("grh-sync-id:" + code));
  const keyId = Buffer.from(digest).toString("hex");
  const url = "/v1/" + keyId;
  const password = await crypto.subtle.importKey("raw", Buffer.from(code), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({
    name: "PBKDF2", salt: Buffer.from("grh-sync-key"), iterations: 200000, hash: "SHA-256",
  }, password, {name: "AES-GCM", length: 256}, false, ["encrypt", "decrypt"]);
  return {
    writes,
    async store(entries) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = Buffer.from(JSON.stringify({version: 1, entries}));
      const ciphertext = await crypto.subtle.encrypt({name: "AES-GCM", iv}, key, data);
      const body = Buffer.concat([iv, Buffer.from(ciphertext)]).toString("base64");
      assert.equal((await send("PUT", {url, body})).status, 200);
    },
    async entries() {
      const data = Buffer.from(records.get(keyId).value, "base64");
      const plaintext = await crypto.subtle.decrypt({
        name: "AES-GCM", iv: data.subarray(0, 12),
      }, key, data.subarray(12));
      let bytes = Buffer.from(plaintext);
      if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes);
      return JSON.parse(bytes).entries;
    },
    fetch(address, {method = "GET", body, headers}) {
      assert.equal(address, endpoint + url);
      return send(method, {url, body, headers: {Origin: origin, ...headers}});
    },
  };
}

test("client shows and records the HTTP failure reason after three retries", {timeout: 5000}, async t => {
  const {advance, fetch, status, storage} = client(t, async () => new Response(null, {status: 503}));
  for (const delay of [0, 4500, 7500]) {
    await advance(delay);
    assert.match(status.textContent, /^Waiting to sync/);
    assert.equal(JSON.parse(storage.getItem(attemptKey)).failure, undefined);
  }
  await advance(10500);
  assert.match(status.textContent, /^Sync failed \(HTTP 503\) · never synced · last attempt just now$/);
  assert.equal(JSON.parse(storage.getItem(attemptKey)).failure, "HTTP 503");
  assert.equal(fetch.mock.callCount(), 4);
});

test("client reruns a 412 against the latest cloud snapshot and uploads the merge", {timeout: 5000}, async t => {
  const remote = await cloud();
  const traffic = [];
  await remote.store({});
  const {advance, status, storage} = client(t, async (address, options) => {
    if (options.method === "PUT" && traffic.length === 1) {
      await remote.store({[solution]: [20, "Concurrent solution"]});
    }
    const response = await remote.fetch(address, options);
    traffic.push([options.method ?? "GET", response.status]);
    return response;
  }, [[mark, "1"], [stampPrefix + mark, "10"]]);

  await advance(0);
  assert.deepEqual(traffic, [["GET", 200], ["PUT", 412], ["GET", 200], ["PUT", 200]]);
  assert.equal(storage.getItem(solution), "Concurrent solution");
  assert.deepEqual(await remote.entries(), {[mark]: [10, "1"], [solution]: [20, "Concurrent solution"]});
  assert.match(status.textContent, /^Synced/);
});

test("client strips the weak ETag prefix that Cloudflare adds when compressing", {timeout: 5000}, async t => {
  const remote = await cloud();
  const traffic = [];
  await remote.store({});
  const {advance, status} = client(t, async (address, options) => {
    const response = await remote.fetch(address, options);
    traffic.push([options.method ?? "GET", response.status]);
    const etag = response.headers.get("ETag");
    if (!etag) return response;
    const headers = new Headers(response.headers);
    headers.set("ETag", "W/" + etag);
    return new Response(response.body, {status: response.status, headers});
  }, [[mark, "1"], [stampPrefix + mark, "10"]]);

  await advance(0);
  assert.deepEqual(traffic, [["GET", 200], ["PUT", 200]]);
  assert.deepEqual(await remote.entries(), {[mark]: [10, "1"]});
  assert.match(status.textContent, /^Synced/);
});

test("client backs up replaced values and leaves newer cloud entries intact", {timeout: 5000}, async t => {
  const remote = await cloud();
  const newer = {[solution]: [20, "Newer cloud solution"], [mark]: [20, null]};
  await remote.store(newer);
  const {advance, storage} = client(t, remote.fetch, [
    [solution, "Stale local solution"], [stampPrefix + solution, "10"],
    [mark, "1"], [stampPrefix + mark, "15"],
  ]);

  await advance(0);
  assert.equal(storage.getItem(solution), "Newer cloud solution");
  assert.equal(storage.getItem(mark), null);
  assert.equal(storage.getItem(stampPrefix + solution), "20");
  assert.equal(storage.getItem(stampPrefix + mark), "20");
  assert.deepEqual(JSON.parse(storage.getItem(backupKey)), [
    {key: solution, timestamp: 10, replacedAt: Date.now(), value: "Stale local solution"},
    {key: mark, timestamp: 15, replacedAt: Date.now(), value: "1"},
  ]);
  assert.equal(remote.writes.length, 1);
  assert.deepEqual(await remote.entries(), newer);
});

test("a missing remote record leaves local values and does not recreate the remote", {timeout: 5000}, async t => {
  const remote = await cloud();
  const {advance, fetch, status, storage} = client(t, remote.fetch, [[mark, "1"]]);
  await advance(0);
  assert.match(status.textContent, /HTTP 404/);
  assert.equal(storage.getItem(mark), "1");
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(remote.writes, []);
});

test("a large compressible snapshot is gzipped and syncs", {timeout: 5000}, async t => {
  const remote = await cloud();
  await remote.store({});
  const value = "x".repeat(maxBytes);
  const {advance, status} = client(t, remote.fetch, [[solution, value]]);
  await advance(0);
  assert.match(status.textContent, /Synced/);
  assert.equal((await remote.entries())[solution][1], value);
});

test("an oversized snapshot remains local", {timeout: 5000}, async t => {
  const remote = await cloud();
  await remote.store({});
  const value = Buffer.concat(Array.from({length: maxBytes / 4096}, () =>
    crypto.getRandomValues(new Uint8Array(4096)))).toString("base64");
  const {advance, fetch, status, storage} = client(t, remote.fetch, [[solution, value]]);
  await advance(0);
  assert.match(status.textContent, /exceeds 256 KB/);
  assert.equal(storage.getItem(solution), value);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(await remote.entries(), {});
});

test("decryption failure leaves cloud and local progress intact", {timeout: 5000}, async t => {
  const {advance, fetch, status, storage} = client(t, async () =>
    Response.json({ciphertext: "not a ciphertext"}, {headers: {ETag: '"unchanged"'}}),
  [[solution, "My local solution"]]);
  await advance(0);
  assert.match(status.textContent, /could not read or decrypt synced data/);
  assert.equal(storage.getItem(solution), "My local solution");
  assert.equal(fetch.mock.callCount(), 1);
});

test("a failed backup leaves the value and its stamp intact", {timeout: 5000}, async t => {
  const remote = await cloud();
  await remote.store({[solution]: [20, "Remote solution"]});
  const local = [[solution, "Local solution"], [stampPrefix + solution, "15"]];
  const {advance, fetch, status, storage} = client(t, remote.fetch, local);
  const setItem = storage.setItem;
  t.mock.method(storage, "setItem", (key, value) => {
    if (key === backupKey) throw new DOMException("Storage is full", "QuotaExceededError");
    return setItem(key, value);
  });
  for (const delay of [0, 4500, 7500, 10500]) await advance(delay);
  assert.match(status.textContent, /^Sync failed/);
  assert.equal(storage.getItem(solution), "Local solution");
  assert.equal(storage.getItem(stampPrefix + solution), "15");
  assert.equal(fetch.mock.callCount(), 4);
  assert.deepEqual(await remote.entries(), {[solution]: [20, "Remote solution"]});
});
