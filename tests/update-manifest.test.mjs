import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('published manifest contains public downloads and digests of the actual packaged files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kurocat-manifest-'));
  try {
    const archive = join(dir, 'KuroCat-v9.9.9-macos-universal.app.tar.gz');
    const dmg = join(dir, 'KuroCat-v9.9.9-macos-universal.dmg');
    const output = join(dir, 'update.json');
    writeFileSync(archive, 'abc');
    writeFileSync(dmg, '');
    const result = spawnSync(process.execPath,
      ['scripts/generate-update-manifest.mjs', 'v9.9.9', output, archive, dmg],
      { encoding: 'utf8', env: { ...process.env, GITHUB_REPOSITORY: 'xiaopengqiu/kurocat' } });
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(readFileSync(output, 'utf8'));
    assert.equal(manifest.tag_name, 'v9.9.9');
    assert.equal(manifest.html_url, 'https://github.com/xiaopengqiu/kurocat/releases/tag/v9.9.9');
    assert.equal(manifest.assets.length, 2);
    assert.deepEqual(manifest.assets[0], {
      name: 'KuroCat-v9.9.9-macos-universal.app.tar.gz',
      browser_download_url: 'https://github.com/xiaopengqiu/kurocat/releases/download/v9.9.9/KuroCat-v9.9.9-macos-universal.app.tar.gz',
      size: 3,
      digest: 'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    });
    assert.equal(manifest.assets[1].digest, 'sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
