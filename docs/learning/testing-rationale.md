# Testing Rationale

The current test suite is intentionally narrow and high-value. In a storage system, the most expensive bugs are usually security leaks, invalid lifecycle transitions, and boundary validation failures, so those got first priority.

## `viewer cannot initiate an upload session` — `tests/auth-permissions.test.ts`

This test matters because write access is more dangerous than read access in shared storage: it consumes quota, creates state, and can become a path to corruption or abuse. The test drives `src/services/fileService.ts` `initiateUpload()`, which must call `src/lib/auth/guards.ts` `requireCanUpload()` before creating file or session records.

A more thorough production suite would add route-level coverage for the exact JSON response from `src/app/api/files/route.ts`, plus matrix coverage for `TENANT_MEMBER`, `TENANT_ADMIN`, `TENANT_OWNER`, and `PLATFORM_ADMIN`.

## `initiate upload validation rejects impossible part counts` — `tests/validation-boundary.test.ts`

This test matters because malformed upload requests should be rejected before they allocate upload-session state or touch storage. It exercises `src/lib/validation/fileSchemas.ts` `parseInitiateUploadInput()`, specifically the cross-field rule that prevents tiny files from declaring absurdly high part counts.

A more thorough production suite would add many more malformed payload cases: empty strings, oversized signed URL expiry, invalid visibilities, and bad base64 payloads sent to `parseUploadPartInput()`.

## `cannot complete an upload while parts are still missing` — `tests/state-transition.test.ts`

This test matters because `READY` is the integrity boundary for downloads. Once a file reaches `READY`, `src/services/accessService.ts` is allowed to reassemble it and return bytes. If `src/services/uploadService.ts` `completeUpload()` ever stopped checking part continuity and count, the system could serve truncated or corrupted files.

A more thorough production suite would add duplicate-part retries, expired upload sessions, quota exhaustion at completion time, and deletion during an in-progress upload.

## `tenant-scoped file lookup does not reveal another tenant's file` — `tests/data-isolation.test.ts`

This test matters because the repository scope is the real safety net in a multi-tenant system. The test proves that after an Acme file is uploaded and completed, `src/services/fileService.ts` cannot retrieve it for a Globex session because `src/repositories/fileRepository.ts` `findByIdAndTenant()` is correctly scoped.

A more thorough production suite would add route-level tests for anonymous downloads of `PUBLIC` files, rejection of private downloads across tenants, and negative tests around the unscoped `findById()` path in `src/services/accessService.ts`.

## Fifth file: `tests/runtime-upload-bounds.test.mjs`

This VM-loader lab (five cases) pins the lower-bound fix in `UploadService.uploadPart`
(`src/services/uploadService.ts:53`). It is described in `astraupskill/`. It is not matched by the
`npm test` glob `tests/*.test.ts` (`package.json:10`), so it only runs when invoked explicitly with
`node --experimental-vm-modules --test tests/runtime-upload-bounds.test.mjs`.

## What each existing test actually pins, precisely

| Test | Line | What would make it fail | What it cannot notice |
|---|---|---|---|
| viewer cannot initiate | `tests/auth-permissions.test.ts:12-27` | `requireCanUpload` removed from `fileService.ts:44` or rank table changed | A route that skips the service; member/admin/owner behaviour |
| impossible part counts | `tests/validation-boundary.test.ts:9-24` | Cross-field rule at `fileSchemas.ts:64` removed | The `sizeBytes: 1` hole in that same rule (any part count accepted) |
| missing parts | `tests/state-transition.test.ts:30-40` | Count check at `uploadService.ts:126` removed | Contiguity, size and quota checks (lines 130-149) — one missing part fails the count first |
| tenant-scoped lookup | `tests/data-isolation.test.ts:41-48` | Tenant filter removed from `fileRepository.ts:57` | The download path, which uses unscoped `findById` and returns 403, not 404 |

Two structural caveats apply to all four: sessions are hand-built objects (`tests/helpers.ts:22-38`),
so `resolveSessionFromHeaders` is never exercised; and no test touches `accessService.ts`, so
signed-token verification (`signedUrls.ts:29-59`) has zero coverage.

## Highest-value tests to add next

1. **Signed URL tamper and expiry.** Create a token, flip one character of the body segment, and
   assert `downloadFile` throws `NotFoundError` (`accessService.ts:86`). **Check:** a 404 with
   message "Signed URL is invalid or expired".
2. **Replica failover.** Complete an upload, delete the replica-A file for part 1 from the temp
   storage root, download. **Check:** the returned buffer equals the original bytes, proving
   `localReplicaStorage.ts:62-63` fell back to replica B.
3. **Delete releases quota.** Complete an 11-byte upload, then `deleteFile`. **Check:**
   `app.db.tenants.get("tenant_acme").usageBytes` goes 0 -> 11 -> 0.
4. **Idempotent replay.** Call `initiateUpload` twice with the same key. **Check:** the second result
   has `reused: true` and the same `file.id`; `app.db.files.size` grew by one, not two.
5. **Expired session.** Mutate `app.db.uploadSessions.get(id).expiresAt` to the past, then upload a
   part. **Check:** `ConflictError` "Upload session has expired".
