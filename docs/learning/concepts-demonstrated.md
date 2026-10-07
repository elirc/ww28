# Concepts Demonstrated

## Service layer
Where to look: `src/services/fileService.ts` — `initiateUpload()` and `deleteFile()` own business rules instead of the route layer.
Also see: `src/services/uploadService.ts` for multipart-specific state transitions.
Risk if wrong: Route handlers become fat, inconsistent, and hard to secure.

## Repository pattern
Where to look: `src/repositories/fileRepository.ts` — `listByTenant()`, `findByIdAndTenant()`, and `upsertChunk()` encapsulate persistence concerns.
Also see: `src/repositories/uploadSessionRepository.ts` for idempotency-keyed session access.
Risk if wrong: Tenant scoping and persistence invariants get copied inconsistently across the codebase.

## Validation boundary
Where to look: `src/lib/validation/fileSchemas.ts` — `parseInitiateUploadInput()` rejects malformed and nonsensical payloads before services run.
Also see: `src/app/api/files/route.ts` where the boundary is applied before `fileService.initiateUpload()`.
Risk if wrong: Bad request shapes leak into business logic and create invalid state.

## Auth/session flow
Where to look: `src/lib/auth/session.ts` — `requireSessionFromHeaders()` derives the tenant-aware session from repositories.
Also see: `src/lib/http/routeContext.ts` for how API routes call it consistently.
Risk if wrong: Users can spoof tenant context or roles by editing headers.

## Role-based access control
Where to look: `src/lib/auth/permissions.ts` — `tenantRoleRank`, `canCreateOrUploadFiles()`, and `canDeleteFile()`.
Also see: `src/lib/auth/guards.ts` for the throwing guard functions services use.
Risk if wrong: Viewers gain write privileges or one tenant can act on another tenant's files.

## Status transitions
Where to look: `src/services/uploadService.ts` — `completeUpload()` is the `UPLOADING -> READY` transition gate.
Also see: `src/services/fileService.ts` `deleteFile()` for the `READY/UPLOADING -> DELETED` path.
Risk if wrong: Incomplete uploads become downloadable or deleted files keep consuming quota.

## Multi-tenancy
Where to look: `src/repositories/fileRepository.ts` — tenant-scoped query methods, especially `findByIdAndTenant()`.
Also see: `src/lib/auth/session.ts` where membership is required for the active tenant.
Risk if wrong: Cross-tenant metadata leaks or unauthorized file access.

## Quota accounting
Where to look: `src/services/uploadService.ts` — `completeUpload()` checks tenant quota before marking a file `READY`.
Also see: `src/repositories/tenantRepository.ts` `adjustUsageBytes()` and `src/services/fileService.ts` `deleteFile()`.
Risk if wrong: Tenants overrun quota silently or usage drifts away from reality.

## Redundant storage
Where to look: `src/lib/storage/localReplicaStorage.ts` — `writeChunk()` duplicates writes and `readChunk()` fails over between replicas.
Also see: `src/repositories/fileRepository.ts` where both replica paths are persisted per chunk.
Risk if wrong: A single missing file becomes permanent data loss despite claiming redundancy.

## Signed URL design
Where to look: `src/lib/security/signedUrls.ts` — `createSignedDownloadToken()` and `verifySignedDownloadToken()`.
Also see: `src/services/accessService.ts` `downloadFile()` for where token validation is enforced before bytes leave the system.
Risk if wrong: Expired or tampered URLs keep working and private files leak.

## Idempotent request handling
Where to look: `src/services/fileService.ts` — `initiateUpload()` consults `findByIdempotencyKey()` before creating a new upload session.
Also see: `src/repositories/uploadSessionRepository.ts` for how idempotency keys are stored per tenant.
Risk if wrong: Client retries create duplicate uploads and duplicate quota charges.
Gap in this implementation: the replay branch (`fileService.ts:54-61`) does not compare the new
request body with the original, so a reused key with a different `sizeBytes` silently returns the
old file.

## Where each concept is demonstrated well, and where it is only partly demonstrated

| Concept | Strongest line | Partial or missing |
|---|---|---|
| Service layer | `uploadService.ts:103-171` keeps the whole `READY` gate in one method | `deleteFile` leaves the upload session `OPEN` (`fileService.ts:111-114`) |
| Validation boundary | Cross-field rule at `fileSchemas.ts:64` | Same rule skips `sizeBytes === 1`; no upper bounds on sizes or counts |
| Auth/session flow | Role from membership, `session.ts:63` | Identity itself is an unauthenticated header |
| Status transitions | `UPLOADING -> READY` only at `uploadService.ts:151` | `FAILED`, `EXPIRED`, `ABORTED` never written |
| Redundant storage | Two writes at `localReplicaStorage.ts:47-48`, failover at `:58-72` | Both replicas share one root directory and disk; checksum stored (`:53`) but never verified |
| Signed URL design | Tenant + file + expiry inside the signed body (`accessService.ts:48-55`) | No revocation; token travels in the query string |
| Quota accounting | Charge at completion, `uploadService.ts:163` | Pre-check at initiation ignores other in-flight uploads (`fileService.ts:63`) |

## Exercise

**Goal:** Turn a concept into a test idea.
**Check:** Pick any row's "Partial or missing" cell and write a one-paragraph test plan whose final
assertion reads a concrete value — for example `app.db.uploadSessions.get(id).status === "OPEN"`
after `deleteFile` on an `UPLOADING` file.
