# Auth And Permissions

Auth is header-based in this learning scaffold so the interesting architecture stays visible without adding a full auth provider. Session resolution happens in `src/lib/auth/session.ts` inside `resolveSessionFromHeaders()` and `requireSessionFromHeaders()`, which read `x-user-id` and `x-tenant-id`, then look up the user in `src/repositories/userRepository.ts` and the tenant role in `src/repositories/membershipRepository.ts`.

Authorization is centralized in `src/lib/auth/permissions.ts` and `src/lib/auth/guards.ts`. The role ranking is defined near the top of `src/lib/auth/permissions.ts` in `tenantRoleRank`, write access is derived by `canCreateOrUploadFiles()`, delete access is decided by `canDeleteFile()`, and tenant read access is enforced by `canReadFileWithinTenant()`. Services call guard functions rather than open-coding checks:

- `src/services/fileService.ts` calls `requireCanUpload()` inside `initiateUpload()` and `requireFileDeleteAccess()` inside `deleteFile()`.
- `src/services/uploadService.ts` calls `requireCanUpload()` before accepting any chunk or completing an upload.
- `src/services/accessService.ts` calls `requireSignedUrlAccess()` when minting signed URLs and `requireFileReadAccess()` before allowing private downloads without a signature.

Multi-tenancy is first-class because the requirements explicitly call for multi-tenant isolation. Tenant scoping is enforced in two places on purpose:

- Session scope: `src/lib/auth/session.ts` only returns an `AuthenticatedSession` if the user has a membership for the requested `x-tenant-id`.
- Repository scope: `src/repositories/fileRepository.ts` uses tenant-scoped methods like `listByTenant()`, `findByIdAndTenant()`, `listChunksByFile()`, and `findChunkByPart()`. This prevents a service from accidentally querying another tenant's rows even if the caller already has a session.

The one intentional exception is `src/repositories/fileRepository.ts` `findById()`, which is used only in `src/services/accessService.ts` for download flows where the file may be public or accessed by a signed URL. That code immediately applies either signed-token verification in `verifySignedDownloadToken()` or tenant access checks in `requireFileReadAccess()`. A stronger engineer notices that this unscoped lookup is safe only because the file bytes are never returned before those checks run.

Private/public access works like this:

- `PUBLIC` files can be downloaded anonymously through `src/services/accessService.ts` `downloadFile()`.
- `PRIVATE` files require either a tenant session that passes `requireFileReadAccess()` or a valid HMAC token from `src/lib/security/signedUrls.ts`.
- Signed URL creation itself still requires tenant membership via `requireSignedUrlAccess()` in `src/lib/auth/guards.ts`.

If this code moved to a real auth provider, the place to swap would be `src/lib/auth/session.ts`. The permission rules in `src/lib/auth/permissions.ts` and the tenant-scoped repository methods would stay intact.

## Line-level walkthrough

- `src/lib/auth/session.ts:40-41` reads the two headers; `:47-51` loads user and membership;
  `:53-55` returns `null` if either is missing; `:57-64` builds the session with
  `tenantRole: membership.role`. `requireSessionFromHeaders` (`:67-80`) turns `null` into 401.
- `src/lib/auth/permissions.ts:14-19` ranks viewer 1, member 2, admin 3, owner 4.
  `canCreateOrUploadFiles` (`:28-30`) needs member. `canDeleteFile` (`:32-49`) allows platform
  admin, then requires same tenant, then owner-of-file **or** at least tenant admin.
  `canGenerateSignedUrl` (`:62-67`) is identical to read access — any viewer in the tenant can mint
  a signed URL for a private file.
- `src/lib/auth/guards.ts` wraps each predicate in a throwing function (lines 22-74).

## Role matrix (derived from the code above)

| Action | Viewer | Member | Admin | Owner |
|---|---|---|---|---|
| List / read metadata in own tenant | yes | yes | yes | yes |
| Initiate upload, upload part, complete | no (403) | yes | yes | yes |
| Delete own file | n/a (cannot upload) | yes | yes | yes |
| Delete someone else's file | no | no | yes | yes |
| Create signed URL | yes | yes | yes | yes |

## Senior-review findings

1. **Status-code inconsistency on cross-tenant private downloads.** Metadata lookups across tenants
   return 404 (`fileRepository.ts:69-77`), but `downloadFile` uses the unscoped `findById`
   (`accessService.ts:69`) and, for a private file with a foreign session, throws
   `AuthorizationError` from `guards.ts:54` -> 403 "You cannot read files from another tenant".
   That confirms the file id exists in another tenant, which the 404 design elsewhere avoids.
2. **Public files are enumerable.** Ids come from a shared counter (`inMemoryDatabase.ts:44-48`:
   `file_000001`, ...), and `PUBLIC` files download with no session (`accessService.ts:88-89`).
3. **Header identity is unauthenticated.** Anyone who can send `x-user-id: user_alice` is alice.
   Swapping in a real provider at `session.ts` is the documented seam.
4. **Platform admin bypass is narrow in practice.** `permissions.ts:36-38` and `:55-57` grant
   cross-tenant rights, but services first scope lookups by `session.activeTenantId`, and a session
   only exists for a tenant where the user has a membership (`session.ts:48-55`).
5. **Signed URLs cannot be revoked.** Stateless HMAC tokens (`signedUrls.ts:19-27`) stay valid until
   expiry (max 86,400 seconds, `fileSchemas.ts:107`). Deleting the file is the only per-file kill
   switch, because `downloadFile` requires `READY` (`accessService.ts:71`).

**Exercise — Goal:** confirm finding 1. **Check:** with alice's acme file `PRIVATE` and `READY`, trace
`downloadFile({ fileId, session: victorSession })`; you should reach `guards.ts:54` and an error
with `statusCode` 403, whereas `fileService.getFileMetadata(victorSession, fileId)` throws 404 (as
asserted in `tests/data-isolation.test.ts:41-48`).
