# Graduated practice

Write your prediction before opening the answer in [06-SOLUTIONS-AND-REVIEW.md](06-SOLUTIONS-AND-REVIEW.md).
Every Check names something you can observe in code, in a thrown error, or in the in-memory
`db` maps of a container built with `createTestApp()` (`tests/helpers.ts:7`).

## Level 1 — classify

**Goal:** Apply the range rule.
A session expects two parts. Classify part numbers `0`, `1`, `2`, `3` as valid or invalid, and
predict which invalid requests would have reached storage under the snapshot code.
**Check:** Your answer matches the call arrays asserted in
`tests/runtime-upload-bounds.test.mjs:30-43` (invalid -> `[]`; valid part 1 ->
`find, write, upsert`).

## Level 2 — placement

**Goal:** Justify the guard's position.
Explain why the validation belongs before base64 decoding and `writeChunk`, and give one
operational consequence of letting `-1` into the path builder at
`src/lib/storage/localReplicaStorage.ts:31`.
**Check:** You can state the exact filename that `-1` would produce and the line number of the
first side effect in `uploadPart`.

## Level 3 — retry

**Goal:** Trace a retry end to end.
A valid part 1 already exists and is uploaded again with different bytes. Predict the repository
and storage calls, the `retriedPart` result, whether the chunk id changes, and why the schema's
unique key `@@unique([fileId, partNumber])` (`prisma/schema.prisma:118`) matters.
**Check:** You can point to `uploadService.ts:80` for the id and to `fileRepository.ts:130-145`
for the in-memory equivalent of the unique key.

## Level 4 — completion

**Goal:** Distinguish range from completeness.
Parts 1 and 3 exist for `expectedParts = 3`. Predict whether `completeUpload` marks the file
`READY` and which line throws. Then explain why count alone would have been insufficient if a
part `0` had been stored historically.
**Check:** You name the error message and line, and you produce a concrete chunk set whose count
equals `expectedParts` but which fails lines 130-134.

## Level 5 — idempotent initiation

**Goal:** Find a gap in idempotency.
Call `fileService.initiateUpload` twice for alice with the same `idempotencyKey` but
`sizeBytes: 10` the first time and `sizeBytes: 9999` the second.
**Check:** Predict `result.reused`, `result.file.sizeBytes` on the second call, and whether any
error is thrown. Cite `src/services/fileService.ts:49-61`.

## Level 6 — race

**Goal:** Reason about an async gap.
`uploadPart` awaits at lines 69 and 72. `completeUpload` is synchronous. Describe an interleaving
of a retry of part 2 and a completion call such that the file ends up `READY` but a later download
fails or returns bytes of the wrong length.
**Check:** Your interleaving names the line in `uploadPart` where the retry is suspended, the
line where `completeUpload` flips status, and the line in `accessService.ts` or
`localReplicaStorage.ts` where the consequence appears.

## Level 7 — compensation design

**Goal:** Design a failure policy.
Design a provider-backed test where storage write succeeds but the metadata upsert fails. Decide
how to clean the orphaned blob and whether the service needs a transaction, compensation, or a
durable outbox/reaper. Keep this separate from the lower-bound fix.
**Check:** Your design states which component owns cleanup, what triggers it, and how it
identifies orphaned blobs given the deterministic path scheme in `localReplicaStorage.ts:30-43`.
