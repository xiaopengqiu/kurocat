import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

const [tag, output, ...files] = process.argv.slice(2);
const repo = process.env.GITHUB_REPOSITORY || 'xiaopengqiu/kurocat';
const releaseUrl = `https://github.com/${repo}/releases`;
const manifest = {
  tag_name: tag,
  html_url: `${releaseUrl}/tag/${tag}`,
  body: `KuroCat ${tag}，更新详情见发布页面。`,
  assets: files.map(file => {
    const data = readFileSync(file);
    const name = basename(file);
    return {
      name,
      browser_download_url: `${releaseUrl}/download/${tag}/${name}`,
      size: data.length,
      digest: `sha256:${createHash('sha256').update(data).digest('hex')}`,
    };
  }),
};
writeFileSync(output, `${JSON.stringify(manifest, null, 2)}\n`);
