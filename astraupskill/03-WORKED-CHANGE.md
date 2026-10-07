# Worked change: close the lower bound

## The diff

Only one statement changed between [snapshots/src/services/uploadService.ts](snapshots/src/services/uploadService.ts)
and [../src/services/uploadService.ts](../src/services/uploadService.ts), both at lines 53-55:

```diff
-    if (input.partNumber > uploadSession.expectedParts) {
-      throw new ValidationError("partNumber exceeds expectedParts");
+    if (input.partNumber < 1 || input.partNumber > uploadSession.expectedParts) {
+      throw new ValidationError("partNumber must be between 1 and expectedParts");
     }
```

(The two files also differ in line endings, so a plain `diff` reports every line as changed; use
`git diff --ignore-cr-at-eol --no-index` or `diff --strip-trailing-cr` to see the real change.)

## Before: what `partNumber: 0` did when calling the service directly

For a session with `expectedParts: 2`:

1. Lines 40-51 pass (member role, session found, `OPEN`, not expired).
2. Old line 53: `0 > 2` is false, so no error.
3. Line 57: the file is still `UPLOADING`, so no error.
4. Line 61 decodes the content.
5. Line 62 looks for an existing part 0 — none.
6. Line 72 writes `part-000000.bin` into both replica directories.
7. Line 79 upserts a chunk row with `partNumber: 0`.
8. Line 90 counts chunks — the zero chunk is included in `uploadedPartCount`.

The malformed chunk then poisoned completion: any later `completeUpload` would see a chunk whose
`partNumber` is not `index + 1` and throw `ConflictError("Upload parts must form a contiguous sequence")`
at line 132, even after parts 1 and 2 arrived (three chunks also fail the count check at line 126
first). No code path deletes a single chunk, so the session could not recover; the only exit was
`deleteFile`, which wipes all chunks (`fileService.ts:104-109`).

## After

The guard throws `ValidationError` (400, code `VALIDATION_ERROR`, `apiErrors.ts:18-22`) before
line 57. The session/file lookups at lines 42-49 still run, but they are reads. No decode, no
blob, no chunk row.

## Why this placement

- **After the lookups, not before them.** The bound comes from `uploadSession.expectedParts`, so
  the session must be loaded first. Loading it also enforces tenancy and lifecycle, so a caller
  from another tenant gets 404 rather than a 400 that would leak `expectedParts`.
- **Before the `UPLOADING` check.** Either order is safe since both are pure checks; this order
  reports the client's own mistake before reporting server-side state.
- **Before decoding.** Base64 decoding at line 61 allocates a buffer proportional to the payload.
  Rejecting first avoids that work for requests that would fail anyway.

## What the change deliberately does not do

- It does not add integer checks (`Number.isInteger`). The route validator owns that
  (`fileSchemas.ts:37-47`).
- It does not touch `completeUpload` or the schema.
- It does not clean up chunk rows created by the old behaviour. In this app that is moot (the
  database is in memory and reseeded per process by `createDemoSeed`, `container.ts:54`), but in a
  persistent system a data audit would be needed.
- It does not change the delete-before-write retry ordering at lines 68-77.

## How the test pins it

[tests/runtime-upload-bounds.test.mjs](../tests/runtime-upload-bounds.test.mjs) lines 30-36 loop
over `[0, -1, 3]` with a two-part fixture and assert both a rejection whose `statusCode` is 400
with a message matching `/between 1/`, and that the `calls` array is still empty. Lines 38-43 send
part 1 and assert `[['find', 1], ['write', 1], ['upsert', 1]]`. Lines 45-60 override
`findChunkByPart` to return an existing chunk for part 2 and assert
`[['delete'], ['write', 2], ['upsert', 2]]`, that the upserted id is `existing-2`, and that
`retriedPart` is `true`.

The `/between 1/` regex only matches the new message, so the zero and negative cases would have
failed against the snapshot twice over: no rejection at all, and a different message for `3`.

## Exercise

**Goal:** Prove to yourself the old code is reachable only via direct calls.
**Check:** Open `src/app/api/uploads/[sessionId]/parts/route.ts:25` and follow
`parseUploadPartInput` to `readPositiveInteger`. Confirm that a JSON body with `"partNumber": 0`
throws `ValidationError("partNumber must be a positive integer")` at `fileSchemas.ts:43` before the
service runs. Then confirm the lab bypasses this by calling `service.uploadPart(...)` directly
(`runtime-upload-bounds.test.mjs:33`).
