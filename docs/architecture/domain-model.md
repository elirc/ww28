# Domain Model

```mermaid
erDiagram
  Tenant ||--o{ TenantMembership : has
  User ||--o{ TenantMembership : joins
  Tenant ||--o{ StoredFile : owns
  User ||--o{ StoredFile : uploads
  StoredFile ||--o{ FileChunk : splits_into
  StoredFile ||--o{ UploadSession : tracked_by
  Tenant ||--o{ UploadSession : scopes
```

## Tenant

- Schema/model: `prisma/schema.prisma` — `model Tenant`
- Primary business logic: `src/repositories/tenantRepository.ts` and quota decisions in `src/services/fileService.ts` / `src/services/uploadService.ts`
- Why it exists: carries the isolation boundary, quota, and usage accounting for every file operation.

## User

- Schema/model: `prisma/schema.prisma` — `model User`
- Primary business logic: `src/repositories/userRepository.ts` and `src/lib/auth/session.ts`
- Why it exists: identifies the authenticated actor and platform-level privileges.

## TenantMembership

- Schema/model: `prisma/schema.prisma` — `model TenantMembership`
- Primary business logic: `src/repositories/membershipRepository.ts` and `src/lib/auth/permissions.ts`
- Why it exists: gives a user a role inside exactly one tenant context at a time.

## StoredFile

- Schema/model: `prisma/schema.prisma` — `model StoredFile`
- Primary business logic: `src/services/fileService.ts`
- Why it exists: stores queryable file metadata, owner, status, visibility, and total size.

## FileChunk

- Schema/model: `prisma/schema.prisma` — `model FileChunk`
- Primary business logic: `src/services/uploadService.ts` and `src/lib/storage/localReplicaStorage.ts`
- Why it exists: tracks each uploaded part, its checksum, and where both replicas were stored.

## UploadSession

- Schema/model: `prisma/schema.prisma` — `model UploadSession`
- Primary business logic: `src/services/uploadService.ts`
- Why it exists: captures multipart upload state, expected part count, expiry, and idempotency.

## Signed Download Token

- Schema/model: no table; it is stateless by design
- Primary business logic: `src/lib/security/signedUrls.ts` and `src/services/accessService.ts`
- Why it exists: grants time-limited download access without persisting another table for each token.

## Status machines as implemented

`StoredFile.status` (`schema.prisma:31-36`):

- `UPLOADING` — set at creation (`fileService.ts:76`).
- `READY` — set only by `completeUpload` (`uploadService.ts:151-153`).
- `DELETED` — set by `deleteFile` from either `UPLOADING` or `READY` (`fileService.ts:111-114`).
- `FAILED` — declared in the schema and styled in `src/components/shared/StatusBadge.tsx:7`, but no
  code path ever sets it.

`UploadSession.status` (`schema.prisma:38-43`):

- `OPEN` — set at creation (`fileService.ts:85`) with `expiresAt` one hour ahead (`:86`).
- `COMPLETED` — set by `completeUpload` (`uploadService.ts:154-161`).
- `ABORTED`, `EXPIRED` — declared but never written. Expiry is enforced only by comparing
  `expiresAt` with the clock (`uploadService.ts:181-183`).

## Invariants and where they live

| Invariant | Enforced by | Notes |
|---|---|---|
| One chunk row per `(file, partNumber)` | `fileRepository.ts:125-155` (match-then-update) | Schema: `@@unique([fileId, partNumber])` at `schema.prisma:118` |
| One upload session per `(tenant, idempotencyKey)` | `fileService.ts:49-61` | Schema: `@@unique([tenantId, idempotencyKey])` at `:138` |
| `usageBytes` = sum of `READY` file sizes | `uploadService.ts:163`, `fileService.ts:116-121` | Clamped at 0 by `tenantRepository.ts:37`, which would hide drift |
| `READY` file's chunk sizes sum to `sizeBytes` | Checked once at `uploadService.ts:141` | Not re-checked afterwards; see the race in `astraupskill/06-SOLUTIONS-AND-REVIEW.md` |

**Exercise — Goal:** find dead states. **Check:** search `src/` for `"FAILED"`, `"EXPIRED"` and
`"ABORTED"`; outside `src/types/storage.ts` you should find only the badge style at
`StatusBadge.tsx:7`.
