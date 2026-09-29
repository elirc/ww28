import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadTypeScript } from './helpers/load-typescript.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const session = { userId: 'user-1', activeTenantId: 'tenant-1', tenantRole: 'TENANT_MEMBER' };

function fixture() {
  const calls = [];
  const file = { id: 'file-1', tenantId: 'tenant-1', sizeBytes: 2, status: 'UPLOADING' };
  const uploadSession = { id: 'upload-1', tenantId: 'tenant-1', fileId: 'file-1', status: 'OPEN', expectedParts: 2, expiresAt: new Date(Date.now() + 60_000) };
  const fileRepository = {
    requireByIdAndTenant: () => file,
    findChunkByPart: (_tenant, _file, part) => { calls.push(['find', part]); return null; },
    upsertChunk: chunk => calls.push(['upsert', chunk.partNumber]),
    listChunksByFile: () => [],
  };
  const uploadSessionRepository = { requireByIdAndTenant: () => uploadSession };
  const storage = { async writeChunk(...args) { calls.push(['write', args[2]]); return { sizeBytes: 2, checksumSha256: 'hash', replicaAPath: 'a', replicaBPath: 'b' }; }, async deleteChunk() { calls.push(['delete']); } };
  const tenantRepository = { requireById: () => ({ id: 'tenant-1' }) };
  return { calls, fileRepository, uploadSessionRepository, storage, tenantRepository, nextId: () => 'chunk-1' };
}

async function serviceFor(f) {
  const { UploadService } = await loadTypeScript('src/services/uploadService.ts', { root });
  return new UploadService(f);
}

for (const partNumber of [0, -1, 3]) {
  test(`rejects out-of-range part number ${partNumber} before storage writes`, async () => {
    const f = fixture(); const service = await serviceFor(f);
    await assert.rejects(service.uploadPart(session, 'upload-1', { partNumber, contentBase64: 'eA==' }), e => e.statusCode === 400 && /between 1/.test(e.message));
    assert.deepEqual(f.calls, []);
  });
}

test('accepts an in-range part and persists it through the real service path', async () => {
  const f = fixture(); const service = await serviceFor(f);
  const result = await service.uploadPart(session, 'upload-1', { partNumber: 1, contentBase64: 'eA==' });
  assert.equal(result.fileId, 'file-1');
  assert.deepEqual(f.calls, [['find', 1], ['write', 1], ['upsert', 1]]);
});

test('upper bound retry preserves chunk identity and deletes before replacing storage', async () => {
  const f = fixture();
  f.fileRepository.findChunkByPart = (tenant, file, part) => {
    assert.deepEqual([tenant, file, part], ['tenant-1', 'file-1', 2]);
    return { id: 'existing-2', partNumber: 2 };
  };
  f.fileRepository.upsertChunk = chunk => {
    assert.equal(chunk.id, 'existing-2');
    assert.equal(chunk.partNumber, 2);
    f.calls.push(['upsert', 2]);
  };
  const service = await serviceFor(f);
  const result = await service.uploadPart(session, 'upload-1', { partNumber: 2, contentBase64: 'eA==' });
  assert.equal(result.retriedPart, true);
  assert.deepEqual(f.calls, [['delete'], ['write', 2], ['upsert', 2]]);
});
