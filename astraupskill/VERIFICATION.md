# Verification and limits

## Recorded evidence (historical)

[evidence/results.json](evidence/results.json) records one check run on 2026-09-22 from a staging
copy of this project:

```text
node --experimental-vm-modules --test tests/runtime-upload-bounds.test.mjs
```

It records `executedTests: 5`, `exitCode: 0`, `passed: true`. The JSON names a TAP log file,
`crud-b06-astra-runtime.log`, but that log is **not present** in this repository's `evidence/`
directory, so the JSON summary is the only artifact available. Re-run the command yourself
before relying on it.

## What the five cases assert

From `tests/runtime-upload-bounds.test.mjs`:

- lines 30-36: part numbers `0`, `-1` and `3` for a two-part session reject with
  `statusCode === 400` and a message matching `/between 1/`, with an empty `calls` array (session
  and file lookups still occur but are not recorded);
- lines 38-43: valid part 1 records `find`, `write`, `upsert`;
- lines 45-60: valid part 2 retried against an existing chunk keeps id `existing-2`, records
  `delete`, `write`, `upsert`, and returns `retriedPart: true`.

The real `UploadService` class, auth guard, permission rules, base64 decoder and error classes are
loaded through `tests/helpers/load-typescript.mjs`; repositories and storage are doubles.

## How to run things yourself

- The lab: the command above, from the project root. It requires a Node version that provides
  `stripTypeScriptTypes` in `node:module` and `vm.SourceTextModule` behind
  `--experimental-vm-modules`.
- The rest of the suite: `npm test`, which runs `node --experimental-transform-types --test tests/*.test.ts`
  (`package.json:10`). This glob does **not** include the `.mjs` lab.

## What is not verified

The check does not execute Next route validation, Prisma uniqueness, the real replica filesystem
adapter, complete-upload assembly, quota mutation, session expiry, or concurrent retries. The fix
closes the lower-bound gap; it does not clean historical malformed chunks.

Known residual risks, with locations:

- The service guard assumes an integer supplied by request validation; `NaN` and fractional values
  pass `uploadService.ts:53`.
- Retry replacement deletes the old blobs (line 69) before writing new ones (line 72), so a write
  failure leaves metadata pointing at missing files. This patch does not make replacement atomic.
- No status re-check after the awaits in `uploadPart`; see finding 1 in
  [06-SOLUTIONS-AND-REVIEW.md](06-SOLUTIONS-AND-REVIEW.md).

Before treating the upload path as production-ready, add tests for durable retry replacement,
missing middle parts, storage-failure compensation, and tenant isolation on the upload endpoints,
and wire the lab into the default test command.
