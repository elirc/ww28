# Concepts: range validation and CRUD boundaries

The upload path enforces several invariants that are easy to blur together. Treat each one as
its own check with its own location in the code.

## 1. Range: which part keys are legal

`expectedParts` is a cardinality contract, not merely an upper limit. With one-based part numbers
the legal set is `{1, 2, ..., expectedParts}`. The old predicate rejected values above the maximum
but accepted `0` and negatives. The current predicate at `src/services/uploadService.ts:53` rejects
both ends before decoding or writing.

Defence in depth: the HTTP route already rejects non-positive integers through
`readPositiveInteger` (`src/lib/validation/fileSchemas.ts:37-47`). The service guard protects
callers that skip the route. Note that the service guard itself does not reject `1.5` or `NaN`
(`NaN < 1` and `NaN > n` are both false), so it relies on the validator for integer-ness.

## 2. Completeness: are all legal keys present

A file can have only legal part numbers and still be missing part 2. `completeUpload` checks this
separately: count equals `expectedParts` (line 126), the sorted part numbers are exactly
`1..n` (lines 130-134), and the summed recorded sizes match both the client's
`expectedTotalSize` and the initiated `file.sizeBytes` (lines 136-143).

Once the range guard exists, "count equals n" plus "every key in 1..n" plus "keys unique" already
implies contiguity, so the loop at lines 130-134 is now a second line of defence. It mattered
before the fix: chunks `{0, 1}` for `expectedParts = 2` have the right count but fail the
`partNumber !== index + 1` check at index 0.

## 3. Idempotency: what happens when the same key arrives twice

There are two idempotency mechanisms, at different levels:

- **Part retry.** `findChunkByPart` (`src/repositories/fileRepository.ts:107-123`) and
  `upsertChunk` (lines 125-155) both match on `(tenantId, fileId, partNumber)`. A repeated valid
  part replaces the metadata and keeps the original chunk id (`uploadService.ts:80`).
- **Upload initiation.** `FileService.initiateUpload` looks up the session by
  `(tenantId, idempotencyKey)` (`src/services/fileService.ts:49-52`) and returns the existing file
  and session with `reused: true` (lines 54-61). The Prisma schema mirrors this with
  `@@unique([tenantId, idempotencyKey])` (`prisma/schema.prisma:138`).

Range validation defines which keys are legal; idempotency defines what a repeat of a legal key
does. Neither replaces the other.

## 4. Tenancy: whose keys these are

Every repository call in `uploadPart` passes `session.activeTenantId` or `file.tenantId`. The same
upload-session id or part number belonging to another tenant is invisible: `requireByIdAndTenant`
throws `NotFoundError` (404), not `AuthorizationError` (403), so a caller cannot even confirm the
id exists. `requireSessionFromHeaders` makes the same choice for a user with no membership in the
requested tenant — 401 rather than 403 — as its comment at `src/lib/auth/session.ts:73-74` explains.

## 5. Lifecycle: when writes are allowed at all

Two status machines gate writes:

- `UploadSession.status`: only `OPEN` sessions accept parts or completion
  (`uploadService.ts:177-179`), and only before `expiresAt` (lines 181-183). Sessions get a
  one-hour expiry at creation (`fileService.ts:86`). Nothing in the code ever writes `EXPIRED` or
  `ABORTED`; expiry is purely a time comparison.
- `StoredFile.status`: parts are accepted only while `UPLOADING` (`uploadService.ts:57`);
  downloads and signed URLs require `READY` (`accessService.ts:42`, `71`).

## 6. Side-effect ordering

Validation that runs after a side effect is not a boundary; it is cleanup. In `uploadPart` all
rejections (lines 40-59) happen before the first side effect (line 69). The ordering of the side
effects themselves has consequences too: the old blob is deleted (line 69) before the new one is
written (line 72), so if the write fails, existing metadata points at missing files until a
successful retry. Because blob file names are deterministic per part
(`localReplicaStorage.ts:31`), `writeFile` would overwrite the old blob anyway; the explicit
delete adds a failure window without adding safety.

## What the lab proves, and what it does not

The VM lab proves pre-write rejection for `0`, `-1`, `3`; a new valid part write; and an
upper-bound retry that keeps its chunk id. It does not prove database uniqueness, replica cleanup
after failure, completion assembly, or behaviour under concurrent requests. Those limitations
matter when reviewing upload correctness.

## Exercise

**Goal:** Separate the invariants in your own words.
**Check:** For each of these inputs, name which numbered concept above rejects it and the exact
line: (a) part `0` sent directly to the service; (b) parts `{1, 3}` with `expectedParts = 3` at
completion; (c) a valid part sent by a `TENANT_VIEWER`; (d) a valid part sent after the session
became `COMPLETED`. Expected: (a) concept 1, line 53; (b) concept 2, line 126 (count is 2 ≠ 3);
(c) the permission guard at line 40 -> `permissions.ts:29`; (d) concept 5, line 177.
