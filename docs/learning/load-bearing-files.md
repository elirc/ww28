# Load-Bearing Files

## src/server/container.ts
- What it does: Assembles the database, repositories, storage adapter, services, and config into one app container.
- What calls it: `src/server/demoApp.ts`, `tests/helpers.ts`
- What it calls: `src/lib/db/inMemoryDatabase.ts`, `src/lib/db/demoSeed.ts`, all repository files, all service files
- What would break or become insecure if this file were wrong: Routes and tests could use inconsistent state or different secrets, which would make auth, signed URLs, and storage behavior diverge.
- What a junior engineer would likely miswrite here: Recreate dependencies in every route instead of centralizing them.

## src/lib/auth/session.ts
- What it does: Resolves `x-user-id` + `x-tenant-id` into a real `AuthenticatedSession`.
- What calls it: `src/lib/http/routeContext.ts`
- What it calls: `src/repositories/userRepository.ts`, `src/repositories/membershipRepository.ts`
- What would break or become insecure if this file were wrong: Users could impersonate roles or switch tenants by editing headers.
- What a junior engineer would likely miswrite here: Trust a role header from the request instead of deriving role from membership data.

## src/repositories/fileRepository.ts
- What it does: Owns file/chunk persistence and tenant-scoped queries.
- What calls it: `src/services/fileService.ts`, `src/services/uploadService.ts`, `src/services/accessService.ts`
- What it calls: `src/lib/db/inMemoryDatabase.ts`
- What would break or become insecure if this file were wrong: Cross-tenant file metadata or chunks could leak.
- What a junior engineer would likely miswrite here: Forget the `tenantId` filter in a query helper and accidentally reuse it everywhere.

## src/services/uploadService.ts
- What it does: Handles multipart part writes, retries, and the transition to `READY`.
- What calls it: `src/app/api/uploads/[sessionId]/parts/route.ts`, `src/app/api/uploads/[sessionId]/complete/route.ts`, tests
- What it calls: `src/lib/utils/base64.ts`, `src/repositories/fileRepository.ts`, `src/repositories/uploadSessionRepository.ts`, `src/repositories/tenantRepository.ts`, `src/lib/storage/localReplicaStorage.ts`
- What would break or become insecure if this file were wrong: Corrupt or incomplete files could be marked downloadable.
- What a junior engineer would likely miswrite here: Trust the client's "complete" call without verifying contiguous parts and real byte totals.

## src/lib/storage/localReplicaStorage.ts
- What it does: Writes two chunk replicas and reads with failover.
- What calls it: `src/services/uploadService.ts`, `src/services/fileService.ts`, `src/services/accessService.ts`
- What it calls: Node `fs/promises`, `path`, `crypto`
- What would break or become insecure if this file were wrong: Redundancy would be fake, deletes could orphan blobs, or downloads could silently truncate.
- What a junior engineer would likely miswrite here: Read only one replica and call the system redundant anyway.

## src/services/accessService.ts
- What it does: Generates signed URLs and reassembles downloadable file bytes.
- What calls it: `src/app/api/files/[fileId]/signed-url/route.ts`, `src/app/api/files/[fileId]/download/route.ts`
- What it calls: `src/lib/security/signedUrls.ts`, `src/lib/auth/guards.ts`, `src/repositories/fileRepository.ts`, `src/lib/storage/localReplicaStorage.ts`
- What would break or become insecure if this file were wrong: Private files could leak to anonymous callers or expired tokens could keep working.
- What a junior engineer would likely miswrite here: Validate the token format but forget to check that it matches the requested file and tenant.

## src/lib/validation/fileSchemas.ts
- What it does: Validates all request bodies before services run.
- What calls it: `src/app/api/files/route.ts`, `src/app/api/uploads/[sessionId]/parts/route.ts`, `src/app/api/uploads/[sessionId]/complete/route.ts`, `src/app/api/files/[fileId]/signed-url/route.ts`
- What it calls: `src/lib/http/apiErrors.ts`
- What would break or become insecure if this file were wrong: Invalid upload sessions and bad chunk payloads would reach deeper layers and create inconsistent state.
- What a junior engineer would likely miswrite here: Validate field types but skip cross-field invariants.

## prisma/schema.prisma
- What it does: Defines the production-target relational data model.
- What calls it: Future Prisma migrations/client generation; the docs use it as the schema source of truth.
- What it calls: Prisma generator and datasource only
- What would break or become insecure if this file were wrong: Repository assumptions about uniqueness, cascade behavior, and state relationships would drift from production persistence.
- What a junior engineer would likely miswrite here: Model file chunks without a uniqueness constraint on `(fileId, partNumber)`.
- Caveat: nothing in the runtime reads this file; it is a target design (see its header comment at lines 1-3).

## Load-bearing lines (quick index)

| File | Line(s) | Why it is load-bearing |
|---|---|---|
| `src/lib/auth/session.ts` | 63 | Role comes from the membership row, not a header |
| `src/lib/auth/permissions.ts` | 14-19 | The whole role ladder; reordering silently changes every guard |
| `src/repositories/fileRepository.ts` | 57, 102-103 | Tenant filter on single reads; tenant filter and sort for chunks (download reassembly depends on the sort, as `accessService.ts:107-108` warns) |
| `src/services/uploadService.ts` | 53, 57, 126-143 | Range, status, completeness and size gates before `READY` |
| `src/services/accessService.ts` | 75-96 | The only place that decides whether bytes leave the system |
| `src/lib/security/signedUrls.ts` | 45-48, 54 | Constant-time compare with a length pre-check; expiry inside the signed body |
| `src/server/container.ts` | 56 | Default signing secret is a string literal |

## Exercise

**Goal:** Feel what "load-bearing" means.
**Check:** For each row above, describe in one sentence the concrete wrong behaviour if that line
were deleted. For example, removing the sort at `fileRepository.ts:103` would not change any test
result today (the `Map` keeps insertion order and parts are usually uploaded in order), but a
part 2 uploaded before part 1 would make line 131 throw at completion.
