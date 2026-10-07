# Guided Reading Path

## Step 1 — src/server/container.ts
**Why read this:** It shows how the whole backend is wired without hiding dependencies behind framework magic.
**What to look for:** Where repositories, services, storage, config, and ID generation are assembled into one container.
**What to trace:** It is called by `src/server/demoApp.ts` and is consumed indirectly by every API route. It calls `src/lib/db/inMemoryDatabase.ts`, all repositories, and all services.
**What a junior would likely miss:** Recreating this container per request would wipe in-memory state and make tests flaky.

## Step 2 — src/lib/auth/session.ts
**Why read this:** It turns raw request headers into a real tenant-aware session.
**What to look for:** `requireSessionFromHeaders()` and why it refuses to trust role headers from the client.
**What to trace:** Called by `src/lib/http/routeContext.ts`; calls `src/repositories/userRepository.ts` and `src/repositories/membershipRepository.ts`.
**What a junior would likely miss:** Tenant membership lookup is part of authentication here, not a later permission check.

## Step 3 — src/lib/auth/permissions.ts
**Why read this:** It is the single source of truth for role behavior.
**What to look for:** `tenantRoleRank`, `canCreateOrUploadFiles()`, `canDeleteFile()`, and `canReadFileWithinTenant()`.
**What to trace:** Called by `src/lib/auth/guards.ts`, then by `src/services/fileService.ts` and `src/services/accessService.ts`.
**What a junior would likely miss:** Delete permission depends on both tenant role and file ownership.

## Step 4 — src/repositories/fileRepository.ts
**Why read this:** Most multi-tenant storage bugs start here.
**What to look for:** Tenant-scoped methods like `listByTenant()` and `findByIdAndTenant()`, plus ordered chunk retrieval in `listChunksByFile()`.
**What to trace:** Called by all three services; calls `src/lib/db/inMemoryDatabase.ts`.
**What a junior would likely miss:** `findById()` is intentionally rare and only safe when paired with access checks.

## Step 5 — src/services/fileService.ts
**Why read this:** It owns file CRUD semantics rather than leaving them in routes.
**What to look for:** `initiateUpload()` and `deleteFile()`, especially quota checks and usage decrement rules.
**What to trace:** Called by `src/app/api/files/route.ts` and `src/app/api/files/[fileId]/route.ts`; calls repositories and `src/lib/auth/guards.ts`.
**What a junior would likely miss:** Quota is checked before initiating, but billed only once a file reaches `READY`.

## Step 6 — src/services/uploadService.ts
**Why read this:** This is the most storage-specific state machine in the codebase.
**What to look for:** `uploadPart()` retry behavior, `completeUpload()` contiguous-part validation, and quota enforcement at completion time.
**What to trace:** Called by `src/app/api/uploads/[sessionId]/parts/route.ts` and `src/app/api/uploads/[sessionId]/complete/route.ts`; calls `src/lib/utils/base64.ts`, repositories, and `src/lib/storage/localReplicaStorage.ts`.
**What a junior would likely miss:** Accepting the last part does not mean the upload is complete.

## Step 7 — src/lib/storage/localReplicaStorage.ts
**Why read this:** It is the concrete blob-storage adapter.
**What to look for:** `writeChunk()` writing both replicas and `readChunk()` failing over from replica A to replica B.
**What to trace:** Called by `src/services/uploadService.ts`, `src/services/fileService.ts`, and `src/services/accessService.ts`.
**What a junior would likely miss:** Redundancy is useless if both replicas share the same failure domain.

## Step 8 — src/services/accessService.ts
**Why read this:** It combines auth, signed access, and file reassembly in one reviewable place.
**What to look for:** `createSignedUrl()` and `downloadFile()`.
**What to trace:** Called by `src/app/api/files/[fileId]/signed-url/route.ts` and `src/app/api/files/[fileId]/download/route.ts`; calls `src/lib/security/signedUrls.ts`, `src/lib/auth/guards.ts`, repository methods, and storage reads.
**What a junior would likely miss:** Global file lookup is only safe because the service checks access before returning bytes.

## Step 9 — src/lib/security/signedUrls.ts
**Why read this:** It shows a small but real security boundary.
**What to look for:** How `createSignedDownloadToken()` binds tenant, file, and expiry; how `verifySignedDownloadToken()` uses `timingSafeEqual()`.
**What to trace:** Called only by `src/services/accessService.ts`.
**What a junior would likely miss:** Expiry must be part of the signed payload, not just a query parameter.

## Step 10 — src/lib/validation/fileSchemas.ts
**Why read this:** It is the request boundary that protects everything underneath.
**What to look for:** `parseInitiateUploadInput()` and its cross-field rule rejecting impossible part counts.
**What to trace:** Called by multiple API route files and by `tests/validation-boundary.test.ts`.
**What a junior would likely miss:** Validation should reject structurally valid but operationally nonsensical input.

## Step 11 — src/app/api/files/route.ts
**Why read this:** It shows what a thin REST boundary looks like in practice.
**What to look for:** The route does session resolution, validation, and service delegation, but no real business logic.
**What to trace:** Called by `src/hooks/useFiles.ts` and external clients; calls `src/lib/http/routeContext.ts`, `src/lib/validation/fileSchemas.ts`, and `src/services/fileService.ts`.
**What a junior would likely miss:** Thin routes are easier to review because the interesting work happens elsewhere.

## Step 12 — tests/data-isolation.test.ts
**Why read this:** It proves the tenant boundary in one sharp example.
**What to look for:** The path from upload creation to a rejected metadata lookup from another tenant.
**What to trace:** Calls `src/services/fileService.ts` and `src/services/uploadService.ts`, which in turn rely on scoped repository methods.
**What a junior would likely miss:** Isolation bugs often show up in metadata reads before they show up in byte access.

## Checkpoints for the path

Use these after the matching step. Each Check is something you can confirm by reading code.

- **After Step 1.** **Goal:** know where state lives. **Check:** you can say why
  `tests/helpers.ts:9-12` passes its own `storageRoot` and `signedUrlSecret` instead of using the
  defaults at `container.ts:55-56`.
- **After Step 2.** **Goal:** understand 401 vs 403. **Check:** you can explain, using the comment at
  `session.ts:73-74`, why a user with no membership in `x-tenant-id` gets 401 rather than 403.
- **After Step 3.** **Goal:** read the role ladder. **Check:** you can state whether bob (acme
  `TENANT_ADMIN`) can delete a file alice uploaded (yes: `permissions.ts:48`) and whether a
  `TENANT_MEMBER` can (no, unless they own it: `:44-46`).
- **After Step 6.** **Goal:** see the async gap. **Check:** you can point to the two `await`s in
  `uploadPart` (lines 69 and 72) and explain why `file.status` read at line 46 may be stale by line 79.
- **After Step 8.** **Goal:** read the download decision tree. **Check:** you can predict the result
  for a `PUBLIC` file requested with an expired `signature` (404 from `accessService.ts:86`, because
  the signature branch at line 75 runs before the visibility branch at line 88).
- **After Step 9.** **Goal:** see why the length check exists. **Check:** you can explain why
  `signedUrls.ts:46` compares lengths before calling `timingSafeEqual` (which throws on unequal
  lengths).

## Optional Step 13 — `tests/runtime-upload-bounds.test.mjs` and `tests/helpers/load-typescript.mjs`

**Why read this:** It shows a second testing style — loading the real service source into a `vm`
context and injecting call-recording doubles.
**What to look for:** The `calls` array in the fixture (lines 9-23) and the empty-array assertion
for invalid part numbers (line 34).
**What a junior would likely miss:** `npm test` does not run this file (`package.json:10` globs
`*.test.ts`).
