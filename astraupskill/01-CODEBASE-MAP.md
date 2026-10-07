# Codebase map

## The layers, top to bottom

| Layer | Files | Role in the upload path |
|---|---|---|
| Route edge | `src/app/api/uploads/[sessionId]/parts/route.ts`, `.../complete/route.ts`, `src/app/api/files/route.ts` | Resolve session from headers, parse JSON, delegate to a service, map errors |
| HTTP helpers | `src/lib/http/routeContext.ts`, `src/lib/http/apiErrors.ts` | `getRequiredSession` (line 17), `handleRouteError` (line 29), typed `AppError` subclasses |
| Validation | `src/lib/validation/fileSchemas.ts` | Hand-written parsers (no zod at runtime, even though `zod` is in `package.json:18`) |
| Auth | `src/lib/auth/session.ts`, `permissions.ts`, `guards.ts` | Header session -> membership lookup -> role rank checks |
| Services | `src/services/fileService.ts`, `uploadService.ts`, `accessService.ts` | Business rules and state transitions |
| Repositories | `src/repositories/*.ts` | Tenant-scoped reads/writes over `InMemoryDatabase` maps, returning `structuredClone` copies |
| Storage | `src/lib/storage/localReplicaStorage.ts` | Writes each chunk to `replica-a` and `replica-b` under a root directory |
| Wiring | `src/server/container.ts`, `src/server/demoApp.ts` | One container per process; `demoApp` is a module-level singleton |

## Walkthrough: `PUT /api/uploads/[sessionId]/parts`

1. `src/app/api/uploads/[sessionId]/parts/route.ts:23` calls `getRequiredSession(request)`, which
   goes to `requireSessionFromHeaders` (`src/lib/auth/session.ts:67`). That reads `x-user-id` and
   `x-tenant-id` (lines 40-41), loads the user and the membership (lines 47-51), and returns
   `null` -> 401 if either is missing (lines 53-55, 75-77). The role comes from the membership
   row, never from a header (line 63).
2. Line 25 parses the body with `parseUploadPartInput` (`fileSchemas.ts:78`): `partNumber` must be
   a positive integer, `contentBase64` a non-empty string.
3. Line 26 awaits `demoApp.services.uploadService.uploadPart(session, sessionId, input)`.
4. Inside `uploadPart` (`src/services/uploadService.ts:35-101`):
   - line 40 `requireCanUpload(session)` -> `canCreateOrUploadFiles` requires at least
     `TENANT_MEMBER` (`permissions.ts:28-30`);
   - lines 42-49 load the upload session and its file, both filtered by `session.activeTenantId`;
     a session id from another tenant becomes `NotFoundError` (`uploadSessionRepository.ts:43-51`);
   - line 51 asserts the session is `OPEN` and not past `expiresAt` (`assertUploadSessionIsWritable`, lines 173-184);
   - line 53 is the bounds guard this course is about;
   - line 57 rejects parts once the file is no longer `UPLOADING`;
   - line 61 decodes base64 (`src/lib/utils/base64.ts:10-24`);
   - lines 62-70 look up an existing chunk for the same part and, if found, delete its blobs;
   - lines 72-77 write the new blob to both replicas;
   - lines 79-88 upsert chunk metadata, reusing the old chunk id on retry (line 80);
   - lines 90-100 return `uploadedPartCount`, `expectedParts`, and `retriedPart`.
5. Any thrown `AppError` becomes JSON `{ error, message }` with its status code via
   `handleRouteError` (`routeContext.ts:29-32` -> `apiErrors.ts:54-72`). Anything else becomes a
   generic 500.

## Walkthrough: `POST /api/uploads/[sessionId]/complete`

`completeUpload` (`uploadService.ts:103-171`) is synchronous. After the same permission, lookup and
writability checks (lines 108-119) it:

- lists chunks sorted by `partNumber` (line 121; sorting is in `fileRepository.ts:103`);
- requires `chunks.length === expectedParts` (line 126);
- requires part numbers to be exactly `1..n` in order (lines 130-134);
- sums recorded chunk sizes and requires them to equal both the client's `expectedTotalSize` and
  the size declared at initiation (lines 136-143);
- re-checks tenant quota (lines 145-149);
- flips the file to `READY` (line 151), the session to `COMPLETED` (lines 154-161), and charges
  usage (line 163).

## Supporting pieces you will meet

- `fileRepository.ts` — `listChunksByFile` (lines 100-105) filters by tenant and file and sorts;
  `findChunkByPart` (lines 107-123) and `upsertChunk` (lines 125-155) both match on
  `(tenantId, fileId, partNumber)`. That triple acts as the in-memory version of the schema's
  `@@unique([fileId, partNumber])` (`prisma/schema.prisma:118`).
- `localReplicaStorage.ts` — chunk file names are deterministic: `part-` + six-digit zero-padded
  part number + `.bin` (line 31), under `replica-a/<tenantId>/<fileId>/` and `replica-b/...`
  (lines 32-43). A part number of `0` would have produced `part-000000.bin`; `-1` produces
  `part-0000-1.bin`, because `padStart` pads the string `"-1"`.
- `container.ts:55-56` — default storage root is `<cwd>/storage` and the default signing secret is
  the literal `"learning-demo-secret"`. Tests override both (`tests/helpers.ts:8-12`).

## Where the fix belongs, and why not elsewhere

- **Route only:** already effectively true via `readPositiveInteger`, but direct service callers
  (tests, scripts, the lab) bypass routes.
- **Schema only:** the Prisma schema has no `CHECK (partNumber >= 1)`; even if it did, the blob
  would be written at line 72 before metadata is persisted at line 79, leaving an orphan.
- **Service, before side effects:** the chosen location. It also runs before decoding, so a bad
  request does not spend CPU on base64 work.

## Exercise

**Goal:** Build your own map of side effects in `uploadPart`.
**Check:** You can list, by line number, every statement in `src/services/uploadService.ts:35-101`
that mutates storage or the database (expected: 69, 72, 79) and every statement that only reads
(42, 46, 62, 90). If your list differs, re-read the method before continuing.
