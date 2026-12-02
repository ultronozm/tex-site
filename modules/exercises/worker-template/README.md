# Deploy progress sync

The site build copies the browser client and word list.  Deploy the Worker in
this directory separately under an account you control.

1. Create a namespace in Cloudflare Workers KV and create a Worker.
2. Replace the starter Worker with [progress-sync.js](progress-sync.js).  In
   `origins`, replace `https://example.com` with the origin of your published
   site.  An origin includes the scheme and host, without a path.  Keep only
   the local origins you use for testing.
3. Add a KV namespace binding named `SYNC` to the Worker.  Disable Workers
   Logs and any enabled tracing or log export before sending sync traffic.
   Invocation logs can include the request URL.
4. Deploy the Worker and copy its HTTPS URL into
   `modules.exercises.sync.endpoint` in the site's `config.json`.
5. Publish the site.  On the index, open **Your progress… → Sync across
   devices** and try creating, joining, and deleting a test code.

For an existing deployment, keep the same endpoint, allowed origin, `SYNC`
binding, and namespace.  Existing codes use the same `/v1/` route and
ciphertext format.

## Storage behavior

A successful PUT sets a 365-day expiry and records the write time in KV
metadata.  A GET refreshes the expiry only if the last write was at least
seven days ago or the metadata is missing.  The refresh writes the same
ciphertext, so its ETag stays the same.  KV permits one write per key per
second and propagates changes across regions asynchronously.  Expect a
delay across regions when joining a new code or after deletion.  The
browser merges timestamped records before uploading.  Conditional requests
reduce conflicting writes.  KV's asynchronous replication and lack of
atomic updates mean a conditional write can use a stale value and an
expiry refresh can race with an update or deletion.  An already connected
client that receives a missing record keeps its local copy.

The 256 KiB limit applies to the encrypted, base64-encoded snapshot.  The
site still saves locally if a snapshot grows beyond that limit.  Sync codes
use six independently sampled words from the
[BIP-39 English word list](https://github.com/bitcoin/bips/blob/master/bip-0039/english.txt).
The client uses its own key derivation and ciphertext format.  Anyone with a
code can read or change the corresponding data.

## Tests

From the tex-site repository, run `node --test tests/exercises/*.test.mjs`.
The Worker tests exercise the template with in-memory KV.  The browser tests
use installed Chrome and synthetic sites with the same nested URL layout as
a published tex-site.  Set `CHROME_BIN` if Chrome is installed somewhere
other than the default location.
