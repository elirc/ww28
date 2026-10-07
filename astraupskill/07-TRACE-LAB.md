# Trace lab

Trace each row by hand against `src/services/uploadService.ts` before comparing with the
expected columns. "Repository reads" below means the session and file lookups at lines 42-49.

## Table A — `uploadPart`, two-part session, fixture from the runtime lab

| Input | Range result (line 53) | Storage | Repository writes | Expected response |
|---|---|---|---|---|
| part 0 | reject lower bound | none | none (reads only) | 400 `VALIDATION_ERROR` |
| part -1 | reject lower bound | none | none (reads only) | 400 `VALIDATION_ERROR` |
| part 3 | reject upper bound | none | none (reads only) | 400 `VALIDATION_ERROR` |
| part 1, new | accept | write part 1 | upsert part 1 | `uploadedPartCount`, `retriedPart: false` |
| part 2, retry | accept | delete, then write | upsert existing id `existing-2` | `retriedPart: true` |

The important observation: invalid rows never create a storage artifact. For valid rows,
`findChunkByPart` (line 62) precedes the write so retry replacement can delete the old chunk first.
Compare with `tests/runtime-upload-bounds.test.mjs:30-60`.

## Table B — `uploadPart` rejections that happen before the range check

Run these against a real container (`createTestApp()`) in your head:

| Situation | First failing line | Error |
|---|---|---|
| Session is victor (globex `TENANT_VIEWER`) | 40 -> `guards.ts:44-46` | 403 "Your tenant role cannot upload files" |
| Upload-session id belongs to acme, caller's active tenant is globex | 42 -> `uploadSessionRepository.ts:47` | 404 "Upload session not found" |
| Session already `COMPLETED` | 51 -> 178 | 409 "Upload session is no longer open" |
| `expiresAt` in the past | 51 -> 182 | 409 "Upload session has expired" |
| File already `DELETED` but session still `OPEN` (see review finding 9) | 57 | 409 "File is not accepting additional parts" |

Note the last row: the range check at line 53 runs before line 57, so a deleted file with an
out-of-range part reports 400, not 409.

## Table C — `completeUpload`, `expectedParts = 3`, declared `sizeBytes = 9`

| Chunks present (partNumber:size) | `expectedTotalSize` | First failing line | Outcome |
|---|---|---|---|
| 1:3, 2:3 | 9 | 126 | 409 "Upload is incomplete" |
| 1:3, 3:3 | 9 | 126 | 409 "Upload is incomplete" |
| 0:3, 1:3, 2:3 (pre-fix data) | 9 | 131 | 409 "Upload parts must form a contiguous sequence" |
| 1:3, 2:3, 3:2 | 9 | 141 | 409 "Assembled size does not match the initiated upload" |
| 1:3, 2:3, 3:3 | 8 | 141 | 409 same message (client total disagrees) |
| 1:3, 2:3, 3:3 | 9, tenant usage at quota - 5 | 147 | 409 "Completing this upload would exceed tenant quota" |
| 1:3, 2:3, 3:3 | 9 | — | file `READY`, session `COMPLETED`, usage += 9 |

## Live-trace checklist

A live trace should record the tenant id on every repository and storage call. A correct range
check does not replace tenant isolation: verify each of `requireByIdAndTenant`,
`findChunkByPart`, `upsertChunk`, `listChunksByFile` and `writeChunk` receives the acme tenant id
in an acme request.

## Exercise

**Goal:** Verify Table C row 3 from first principles.
**Check:** With chunks sorted by `partNumber` (`fileRepository.ts:103`), index 0 holds part 0;
`0 !== 0 + 1` is true at line 131, so line 132 throws. You should be able to state why the count
check at line 126 did **not** catch this row (three chunks, three expected).

The staged evidence proves control flow with doubles; it does not prove filesystem durability or
database uniqueness. Tables B and C are derived from reading the code, not from recorded runs.
