# Testing and debugging

## Two test harnesses live in this repo

| Harness | Files | How it runs |
|---|---|---|
| Node test runner with type stripping | `tests/*.test.ts` (four files) + `tests/helpers.ts` | `npm test` -> `node --experimental-transform-types --test tests/*.test.ts` (`package.json:10`) |
| VM loader lab | `tests/runtime-upload-bounds.test.mjs` + `tests/helpers/load-typescript.mjs` | Must be run explicitly: `node --experimental-vm-modules --test tests/runtime-upload-bounds.test.mjs` |

The `.test.ts` files build a full container with `createTestApp()` (`tests/helpers.ts:7-20`): real
in-memory database, real repositories, real services, and a real `LocalReplicaStorage` pointed at a
fresh `mkdtempSync` directory that `dispose()` deletes. They exercise filesystem writes for real.

The `.mjs` lab loads only `src/services/uploadService.ts` and its imports through
`loadTypeScript` and injects hand-written doubles. It records calls rather than touching disk.

## How the VM loader works

`tests/helpers/load-typescript.mjs`:

- creates a fresh `vm` context with a small set of globals (line 10);
- allows only `node:crypto`, `node:util`, `node:buffer` as builtins (line 12);
- resolves imports relative to the importing file, trying `.ts`/`.js`/`index.ts` (lines 23-30);
- refuses to load anything outside the project root (lines 34-35);
- strips TypeScript type syntax with `stripTypeScriptTypes(..., { mode: 'transform' })` (line 38)
  and compiles the result as a `vm.SourceTextModule` (line 39).

Because classes are evaluated in a different realm, `error instanceof ValidationError` against
a class imported in the test file would be false. The lab therefore asserts on
`e.statusCode === 400` and the message regex (`runtime-upload-bounds.test.mjs:33`).

## Reading the call arrays

The fixture (`runtime-upload-bounds.test.mjs:9-23`) pushes to `calls` from three places:
`findChunkByPart` -> `['find', part]`, `writeChunk` -> `['write', part]`, `deleteChunk` ->
`['delete']`, and `upsertChunk` -> `['upsert', part]`. Session and file lookups are not
recorded.

When an invalid-part case fails, look at the first entry:

- `find` — the range check moved after `findChunkByPart` (line 62);
- `write` — storage can receive malformed input;
- `upsert` — metadata persistence is exposed.

For a valid new part the expected sequence is `find, write, upsert`. For a retry it is
`delete, write, upsert` — note there is no `find` entry in the retry case because that test
replaces `findChunkByPart` with a function that asserts its arguments but does not record (lines 47-50). If `retriedPart` is
wrong, inspect whether `findChunkByPart` returned a row before suspecting the range logic.

## Debugging the `.test.ts` suite

- Errors in these tests are same-realm, so `assert.throws(fn, err => err instanceof ConflictError)`
  works (e.g. `tests/state-transition.test.ts:30-38`).
- `createTestApp()` creates a brand-new container per test. If you see state leaking between
  tests, check you are not importing `demoApp` (`src/server/demoApp.ts:10`), which is a
  process-wide singleton seeded once.
- The demo seed (`src/lib/db/demoSeed.ts`) has tenants `tenant_acme` (quota 10,000,000 bytes) and
  `tenant_globex` (5,000,000), and users alice (acme owner), bob (acme admin), pam (platform admin
  with an acme admin membership) and victor (globex viewer). Ids are deterministic:
  `nextId` produces `file_000001`, `upload_000002`, ... from one shared counter
  (`src/lib/db/inMemoryDatabase.ts:44-48`).

## Blind spots worth knowing before you trust a green run

1. `npm test` never runs the lab, so CI wired to `npm test` would not notice a regression of the
   lower-bound fix.
2. No test calls an API route handler; `handleRouteError` status mapping is untested.
3. No test covers `accessService` at all — signed URL creation, token tampering, expiry, public
   downloads, and replica failover in `readChunk` (`localReplicaStorage.ts:58-72`) are unexercised.
4. No test covers `deleteFile`, idempotent `initiateUpload` replay, quota exhaustion, or session
   expiry.
5. No test issues concurrent requests; the async gap inside `uploadPart` (between line 57 and
   line 79) is where ordering bugs would live.

## Exercise

**Goal:** Write (on paper or in a scratch branch) the missing completion test the original docs
recommended.
**Check:** Your test initiates `totalParts: 3`, uploads parts 1 and 3 through
`app.services.uploadService.uploadPart`, then calls `completeUpload`. It should assert a
`ConflictError` with message `"Upload is incomplete"` (from `uploadService.ts:127`), and then
assert `app.db.files.get(fileId).status` is still `"UPLOADING"`.
