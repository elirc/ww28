# Separate solutions and review rubric

## Solutions

**Level 1.** `1` and `2` are valid; `0` and `3` are invalid. Under the snapshot code `3` was already
rejected (old message "partNumber exceeds expectedParts"), but `0` passed the guard and reached
`findChunkByPart`, `writeChunk` and `upsertChunk`. Under the current code all invalid values
produce an empty call list.

**Level 2.** The guard sits before decoding so malformed input cannot consume CPU, create a
path, or write a chunk row. `-1` produces `part-0000-1.bin` because `String(-1).padStart(6, "0")`
pads the two-character string `"-1"` with four zeros. The first side effect in `uploadPart` is
`storage.deleteChunk` at line 69 (only on retry); for a new part it is `storage.writeChunk` at
line 72.

**Level 3.** `findChunkByPart` returns the existing row; `deleteChunk` removes both replica
files; `writeChunk` writes the replacement to the same deterministic paths; `upsertChunk` updates
the row matched on `(tenantId, fileId, partNumber)` and keeps `existingChunk.id`
(`uploadService.ts:80`). The response has `retriedPart: true`. The unique key matters because
without it a persistent store could hold two rows for part 1; `listChunksByFile` would then return
`n + 1` chunks and completion would fail its count check, or worse, a download could concatenate
both.

**Level 4.** Completion throws `ConflictError("Upload is incomplete")` at line 127 because the
count is 2, not 3. A historical chunk set `{0, 1, 2}` for `expectedParts = 3` has the right count
but fails lines 130-134 at index 0 (`0 !== 1`).

**Level 5.** No error. The second call returns `reused: true` and the **first** file, with
`sizeBytes: 10` (`fileService.ts:54-61`). The differing payload is silently ignored. A client that
reused a key by mistake would upload 9,999 bytes of parts and then fail completion at
`uploadService.ts:141` with "Assembled size does not match the initiated upload", far from the
real cause. Common fixes: store a hash of the request body with the key and return 409/422 on
mismatch.

**Level 6.** One interleaving, assuming parts 1 and 2 already exist with correct sizes:
1. Client A retries part 2 with bytes of a different length. `uploadPart` passes the status check
   at line 57, finds the existing chunk (line 62) and suspends at `await deleteChunk` (line 69).
2. Client B calls `completeUpload`. The chunk rows still describe the old part 2, so count, order and
   size checks pass; line 151 sets `READY`, line 163 charges quota.
3. Client A resumes, writes the new blob (line 72) and upserts metadata (line 79) with the new
   size. Nothing re-checks `file.status` after the awaits.
Result: a `READY` file whose `sizeBytes` no longer matches the sum of its chunk sizes; a download
(`accessService.ts:98-112`) returns a buffer of a different length than the stored metadata. If
client B completes after the delete but before the write, a concurrent download fails with
`StorageError` from `localReplicaStorage.ts:67` because both replica files are briefly missing.

**Level 7.** A database transaction alone cannot roll back a filesystem write. Options: write the
blob to a temporary name and rename after the metadata commit; or record a "pending blob" row
before writing and have a reaper delete blobs with no committed chunk row. Because paths are
deterministic (`localReplicaStorage.ts:30-43`), a reaper can enumerate
`replica-a/<tenantId>/<fileId>/part-*.bin` and compare against chunk rows.

## Review rubric for the bounds patch

- Exact inclusive bounds: `< 1` and `> expectedParts`.
- Stable error category (400 `VALIDATION_ERROR`).
- Zero chunk mutations on invalid input, proven by an observable (the `calls` array).
- The test calls the real class; reject a test that only invokes the predicate or copies it.
- Ask whether direct service callers are now protected (yes) and whether integer-ness is
  enforced at the service (no — `NaN` and `1.5` still pass line 53; the route validator owns that).
- Ask whether historical malformed chunks need a cleanup plan.
- Ask whether the lab runs in the default test command (it does not — `package.json:10`).

## Senior-review findings in the surrounding code

These were found while grounding this course. None are fixed by the bounds patch.

1. **No status re-check after awaits in `uploadPart`** — `src/services/uploadService.ts:57` vs
   `:69-88`. See Level 6. Fix: re-read the file and session after the writes and refuse to upsert
   if no longer `UPLOADING`/`OPEN`, or serialize per upload session.
2. **Idempotency key ignores payload** — `src/services/fileService.ts:49-61`. See Level 5. It also
   returns a `DELETED` file or a `COMPLETED` session on replay without signalling either.
3. **Validator lets `sizeBytes: 1` declare any part count** — `src/lib/validation/fileSchemas.ts:64`.
   The condition `totalParts > sizeBytes && sizeBytes > 1` is false when `sizeBytes` is 1, so
   `{ sizeBytes: 1, totalParts: 1000 }` is accepted. There is also no maximum for `sizeBytes`,
   `totalParts`, or the decoded chunk size, and no `mimeType` allowlist.
4. **Base64 decoding never really fails** — `src/lib/utils/base64.ts:10-24`. `Buffer.from(s, "base64")`
   skips invalid characters instead of throwing, so mixed garbage decodes to partial bytes. Only
   an all-invalid string reaches line 17, and that `ValidationError` is caught by the `catch` at
   line 21 and replaced with a different message.
5. **Checksums are stored but never verified** — computed at `localReplicaStorage.ts:53`, persisted
   at `uploadService.ts:85`, never read. `readChunk` (lines 58-72) fails over to replica B only
   when replica A cannot be read, not when it is corrupt.
6. **`content-disposition` built from user input** — `src/app/api/files/[fileId]/download/route.ts:34`
   interpolates `originalName` unescaped. A name containing `"` breaks the header value; non-ASCII
   names are not encoded.
7. **Header-only identity** — `src/lib/auth/session.ts:40-41` trusts `x-user-id`/`x-tenant-id`
   from any client; there is no secret or cookie. Acceptable for a demo, but anyone can act as
   alice. The UI hard-codes alice's headers (`src/hooks/useFiles.ts:6-9`).
8. **Expired sessions never transition** — no code writes `EXPIRED` or `ABORTED`. Abandoned
   `UPLOADING` files and their blobs stay forever; `listByTenant` still shows them
   (`fileRepository.ts:23` only hides `DELETED`).
9. **Deleting an `UPLOADING` file leaves its session `OPEN`** — `fileService.ts:111-114` updates
   only the file. Parts are then refused by the file-status check, but the session row is stale.
10. **Platform-admin branches are mostly unreachable** — `permissions.ts:36-38` and `55-57` grant
    cross-tenant access, but every service first loads the file with
    `requireByIdAndTenant(fileId, session.activeTenantId)` and the session itself requires a
    membership in that tenant (`session.ts:48-55`). The bypass only matters inside the
    platform admin's own tenants.
11. **Signed URL in the query string** — `accessService.ts:59` puts the token in the URL, where it
    can end up in logs and `Referer` headers; tokens cannot be revoked short of changing the
    secret, and the default secret is a literal in `container.ts:56`.
12. **Test blind spots** — no tests for `accessService`, `deleteFile`, route handlers, quota
    exhaustion, expiry, or concurrency; the bounds lab is outside `npm test`.
