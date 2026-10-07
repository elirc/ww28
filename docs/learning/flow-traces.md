# Flow Traces

## Flow: Tenant file list
1. `src/components/storage/StorageDashboard.tsx` — render path uses `useFiles()`
2. `src/hooks/useFiles.ts` — `useFiles()` issues `GET /api/files` with demo tenant headers
3. `src/app/api/files/route.ts` — `GET()`
4. `src/lib/http/routeContext.ts` — `getRequiredSession()`
5. `src/lib/auth/session.ts` — `requireSessionFromHeaders()`
6. `src/repositories/userRepository.ts` — `findById()`
7. `src/repositories/membershipRepository.ts` — `findByTenantAndUser()`
8. `src/services/fileService.ts` — `listFiles()`
9. `src/repositories/fileRepository.ts` — `listByTenant()`
10. Returns `{ data: FileListItem[] }`

## Flow: Initiate multipart upload
1. External client — `POST /api/files`
2. `src/app/api/files/route.ts` — `POST()`
3. `src/lib/http/routeContext.ts` — `getRequiredSession()`
4. `src/lib/auth/session.ts` — `requireSessionFromHeaders()`
5. `src/lib/validation/fileSchemas.ts` — `parseInitiateUploadInput()`
6. `src/services/fileService.ts` — `initiateUpload()`
7. `src/lib/auth/guards.ts` — `requireCanUpload()`
8. `src/repositories/tenantRepository.ts` — `requireById()`
9. `src/repositories/uploadSessionRepository.ts` — `findByIdempotencyKey()`
10. `src/repositories/fileRepository.ts` — `create()`
11. `src/repositories/uploadSessionRepository.ts` — `create()`
12. Returns `{ data: { file, uploadSession, reused } }`

## Flow: Retry one uploaded chunk
1. External client — `PUT /api/uploads/[sessionId]/parts`
2. `src/app/api/uploads/[sessionId]/parts/route.ts` — `PUT()`
3. `src/lib/validation/fileSchemas.ts` — `parseUploadPartInput()`
4. `src/services/uploadService.ts` — `uploadPart()`
5. `src/repositories/uploadSessionRepository.ts` — `requireByIdAndTenant()`
6. `src/repositories/fileRepository.ts` — `requireByIdAndTenant()`
7. `src/lib/utils/base64.ts` — `decodeBase64ToBuffer()`
8. `src/repositories/fileRepository.ts` — `findChunkByPart()`
9. `src/lib/storage/localReplicaStorage.ts` — `deleteChunk()` for retry, then `writeChunk()`
10. `src/repositories/fileRepository.ts` — `upsertChunk()`
11. `src/repositories/fileRepository.ts` — `listChunksByFile()`
12. Returns `{ data: { fileId, uploadedPartCount, expectedParts, retriedPart } }`

## Flow: Complete upload and charge quota
1. External client — `POST /api/uploads/[sessionId]/complete`
2. `src/app/api/uploads/[sessionId]/complete/route.ts` — `POST()`
3. `src/lib/validation/fileSchemas.ts` — `parseCompleteUploadInput()`
4. `src/services/uploadService.ts` — `completeUpload()`
5. `src/repositories/uploadSessionRepository.ts` — `requireByIdAndTenant()`
6. `src/repositories/fileRepository.ts` — `requireByIdAndTenant()`
7. `src/repositories/fileRepository.ts` — `listChunksByFile()`
8. `src/repositories/tenantRepository.ts` — `requireById()`
9. `src/repositories/fileRepository.ts` — `update()` sets `READY`
10. `src/repositories/uploadSessionRepository.ts` — `update()` sets `COMPLETED`
11. `src/repositories/tenantRepository.ts` — `adjustUsageBytes()`
12. Returns `{ data: { file, uploadSession } }`

## Flow: Permission rejection for viewer upload
1. External client — `POST /api/files`
2. `src/app/api/files/route.ts` — `POST()`
3. `src/lib/validation/fileSchemas.ts` — `parseInitiateUploadInput()`
4. `src/services/fileService.ts` — `initiateUpload()`
5. `src/lib/auth/guards.ts` — `requireCanUpload()` throws `AuthorizationError`
6. `src/lib/http/apiErrors.ts` — `toErrorResponse()`
7. `src/lib/http/routeContext.ts` — `handleRouteError()`
8. Returns `403`

## Flow: Signed URL download for a private file
1. External client — `POST /api/files/[fileId]/signed-url`
2. `src/app/api/files/[fileId]/signed-url/route.ts` — `POST()`
3. `src/lib/validation/fileSchemas.ts` — `parseCreateSignedUrlInput()`
4. `src/services/accessService.ts` — `createSignedUrl()`
5. `src/repositories/fileRepository.ts` — `requireByIdAndTenant()`
6. `src/lib/auth/guards.ts` — `requireSignedUrlAccess()`
7. `src/lib/security/signedUrls.ts` — `createSignedDownloadToken()`
8. Returns signed URL
9. External client — `GET /api/files/[fileId]/download?signature=...`
10. `src/app/api/files/[fileId]/download/route.ts` — `GET()`
11. `src/services/accessService.ts` — `downloadFile()`
12. `src/lib/security/signedUrls.ts` — `verifySignedDownloadToken()`
13. `src/repositories/fileRepository.ts` — `listChunksByFile()`
14. `src/lib/storage/localReplicaStorage.ts` — `readChunk()`
15. Returns file bytes

## Corrections and missing steps

- **Retry flow:** the service performs its range and status checks (`uploadService.ts:51-59`) between
  steps 6 and 7. A session-resolution step is missing between steps 2 and 3: the route calls
  `getRequiredSession` first (`parts/route.ts:23`), then parses the body (line 25).
- **Complete flow:** between steps 7 and 8 the service runs the count, contiguity and size checks
  (`uploadService.ts:126-143`); between steps 8 and 9 it runs the quota check (lines 147-149).
- **Signed URL flow:** the UI's "signed URL" button (`src/components/storage/FileTable.tsx:38-45`)
  triggers `useCreateSignedUrl` (`src/hooks/useFiles.ts:34-55`), which always requests a 900-second
  token as alice.

## Flow: Delete a file

1. External client — `DELETE /api/files/[fileId]`
2. `src/app/api/files/[fileId]/route.ts` — `DELETE()` (lines 30-42)
3. `src/lib/http/routeContext.ts` — `getRequiredSession()`
4. `src/services/fileService.ts` — `deleteFile()` (lines 92-126)
5. `src/repositories/fileRepository.ts` — `requireByIdAndTenant()` (404 across tenants)
6. `src/lib/auth/guards.ts` — `requireFileDeleteAccess()` -> `permissions.ts` `canDeleteFile()`
7. Early return if already `DELETED` (line 100-102) — the call is idempotent
8. `src/repositories/fileRepository.ts` — `listChunksByFile()`
9. `src/lib/storage/localReplicaStorage.ts` — `deleteChunk()` per chunk, using `Promise.allSettled`
   so filesystem errors are swallowed (lines 74-79)
10. `src/repositories/fileRepository.ts` — `deleteChunksByFile()`
11. `src/repositories/fileRepository.ts` — `update()` sets `DELETED` and `deletedAt`
12. `src/repositories/tenantRepository.ts` — `adjustUsageBytes(-size)` only if the file was `READY`
13. Returns `{ data: StoredFileRecord }` with status `DELETED`

## Exercise

**Goal:** Trace a flow you have not seen.
**Check:** Write the step list for `GET /api/files/[fileId]` (metadata). You should end up with five
steps: route `GET` (`[fileId]/route.ts:16-28`), `getRequiredSession`, `fileService.getFileMetadata`
(`fileService.ts:36-41`), `fileRepository.requireByIdAndTenant`, and a 200 with the full
`StoredFileRecord` — including `totalParts`, `updatedAt` and `deletedAt`, which the list endpoint's
`FileListItem` projection omits (`fileRepository.ts:26-36`).
