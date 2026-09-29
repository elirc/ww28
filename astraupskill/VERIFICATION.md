# Verification and limits

Executed from the staged `ww28` project:

```text
node --experimental-vm-modules --test tests/runtime-upload-bounds.test.mjs
```

Five cases passed: part numbers 0, -1, and 3 are rejected for a two-part session with no chunk lookup, metadata write or storage calls (session and file repository reads still occur), valid part 2 retries with its existing id, and valid part 1 reaches the production service's find, storage write, and upsert path. The actual `UploadService` class was loaded through the VM helper with explicit constructor dependencies. Results are in [evidence/results.json](evidence/results.json), with the TAP log at [evidence/crud-b06-astra-runtime.log](evidence/crud-b06-astra-runtime.log).

The check does not execute Next route validation, Prisma uniqueness, a real replica filesystem, complete-upload assembly, quota mutation, or concurrent retries. The production fix closes the lower-bound gap; it does not clean historical malformed chunks. Run the project's normal typecheck and provider-backed upload tests before release. A follow-up should cover durable retry replacement, missing middle parts, storage failure compensation, and tenant isolation. The evidence therefore supports the exact range and pre-write behavior claimed here, within the stated service-level boundary.
The guard assumes an integer supplied by request validation: it does not by itself reject fractional numbers or NaN. Retry replacement deletes the old chunk before writing new storage, so a write failure can leave the prior metadata without its blob. This patch does not make storage replacement atomic.

## Astra execution evidence

The captured focused production-source suite executed 5 tests: all passed, zero failed and zero skipped. Read the [captured output](evidence/crud-b06-astra-runtime.log) and [exact command and limits](evidence/results.json). Earlier check records remain preserved in the workspace.
