# WW28 upload-part bounds course

This course follows the multipart write path of a small "S3-lite" learning app
(`package.json` names it `s3-lite-learning-project`). The runtime core is an in-memory
database plus a local two-replica blob store; `prisma/schema.prisma` describes the intended
production schema but is not wired to anything (its header comment at lines 1-3 says so).

The anchor change is one line in [uploadService.ts](../src/services/uploadService.ts). An upload
session declares `expectedParts`; every part request must identify a number from 1 through that
bound. The guard at `src/services/uploadService.ts:53` is now two-sided:

```ts
if (input.partNumber < 1 || input.partNumber > uploadSession.expectedParts) {
  throw new ValidationError("partNumber must be between 1 and expectedParts");
}
```

The original version (preserved in [snapshots/src/services/uploadService.ts](snapshots/src/services/uploadService.ts),
same line) only had `input.partNumber > uploadSession.expectedParts`. Because the guard runs after
the session/file lookups but before `decodeBase64ToBuffer` (line 61), `findChunkByPart` (line 62),
`storage.writeChunk` (line 72), and `upsertChunk` (line 79), closing the lower bound means a bad
part number now produces zero storage or chunk-metadata side effects.

## Why the route-level validator did not already catch this

`parseUploadPartInput` in `src/lib/validation/fileSchemas.ts:78-85` calls `readPositiveInteger`
(lines 37-47), which already rejects `0`, negatives and fractions. So the HTTP path
`PUT /api/uploads/[sessionId]/parts` was protected. The service-level gap mattered for any
caller that reaches `UploadService.uploadPart` directly — tests, scripts, a future queue
consumer — which is exactly how the runtime lab calls it. This is the lesson of the course:
a service should not rely on one particular caller having validated its inputs.

## Course map

| File | What it teaches |
|---|---|
| [01-CODEBASE-MAP.md](01-CODEBASE-MAP.md) | Where every layer lives, with line numbers for the upload path |
| [02-CONCEPTS.md](02-CONCEPTS.md) | Range vs completeness vs idempotency vs tenancy as separate invariants |
| [03-WORKED-CHANGE.md](03-WORKED-CHANGE.md) | The before/after diff and why it sits where it does |
| [04-TESTING-AND-DEBUGGING.md](04-TESTING-AND-DEBUGGING.md) | How the VM-loader lab works and how to read its call arrays |
| [05-PRACTICE.md](05-PRACTICE.md) | Graduated exercises, each with a Goal and a concrete Check |
| [06-SOLUTIONS-AND-REVIEW.md](06-SOLUTIONS-AND-REVIEW.md) | Answers plus a senior-review findings list with file:line |
| [07-TRACE-LAB.md](07-TRACE-LAB.md) | Input-by-input trace tables for `uploadPart` and `completeUpload` |
| [VERIFICATION.md](VERIFICATION.md) | What the recorded evidence does and does not prove |

The `docs/architecture/` and `docs/learning/` trees describe the whole app (tenancy,
signed URLs, quota, replicas). Read this course first for depth on one path, then those for breadth.

## What the lab does and does not cover

[tests/runtime-upload-bounds.test.mjs](../tests/runtime-upload-bounds.test.mjs) loads the real
`UploadService` source through `tests/helpers/load-typescript.mjs` (which strips TypeScript types
with `node:module`'s `stripTypeScriptTypes` and evaluates the result in a `vm` context). It injects
fake repositories and storage that record calls. It contains five cases: part numbers `0`, `-1`
and `3` are rejected for a two-part session with an empty call list; part 1 produces
`find, write, upsert`; and a retry of part 2 produces `delete, write, upsert` while keeping the
existing chunk id.

It does not run Next routes, the request validators, Prisma, the real filesystem replica adapter,
`completeUpload`, quota accounting, or concurrent retries. Note also that `npm test`
(`package.json:10`) globs `tests/*.test.ts` only, so this `.mjs` lab is **not** part of the default
test script; it needs its own command (see [VERIFICATION.md](VERIFICATION.md)).

## Ground rules for learners

- Every claim in this course should be checkable by opening the cited file and line.
- When an exercise says **Check**, it names something you can observe: a thrown error's
  `statusCode`, an entry in a call array, a value in the in-memory `db` maps, or a line of code.
- Recorded test results in `evidence/` are historical; re-run the command yourself before
  treating them as current.
