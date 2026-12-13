// Compare the real Pages endpoints with the immutable checkout, including valid
// empty feeds. Transport success alone does not establish a current deployment.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';

const base = 'https://mrmohaamd-cmyk.github.io/Legal-Market-Monitor/';
const paths = ['opportunities.json', 'saudilaw-publication-candidates.json',
  'saudilaw-source-coverage.json', 'saudilaw-owner-jobs.json', 'saudilaw-owner-bundles.json'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export async function verifyPages({request = fetch, pause = wait, delays = [0, 5000, 15000, 30000]} = {}) {
  const expected = await Promise.all(paths.map(async path => {
    const bytes = await readFile(new URL('../dist/' + path, import.meta.url));
    JSON.parse(bytes.toString('utf8'));
    return {path, length:bytes.length, digest:sha(bytes)};
  }));
  let failures = [];
  for (const delay of delays) {
    if (delay) await pause(delay);
    const observations = await Promise.all(expected.map(async ({path, length, digest}) => {
      try {
        const result = await request(new URL(path, base), {
          redirect:'error', cache:'no-store', signal:AbortSignal.timeout(12000)
        });
        if (result.status !== 200) return path + ' HTTP ' + result.status;
        const bytes = Buffer.from(await result.arrayBuffer());
        const actual = sha(bytes);
        if (bytes.length !== length || digest !== actual) return path + ' expected ' + digest + ' received ' + actual;
        return null;
      } catch (error) { return path + ' ' + error.message; }
    }));
    failures = observations.filter(Boolean);
    if (!failures.length) return expected;
    console.warn(failures.join('\n'));
  }
  throw new Error('Pages verification failed: ' + failures.join(', '));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify({commit:process.env.GITHUB_SHA, verified:await verifyPages()}));
