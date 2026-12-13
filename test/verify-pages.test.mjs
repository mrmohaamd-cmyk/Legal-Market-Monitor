import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {verifyPages} from '../scripts/verify-pages.mjs';

const serve = async url => {
  assert.equal(url.origin, 'https://mrmohaamd-cmyk.github.io');
  assert.ok(url.pathname.startsWith('/Legal-Market-Monitor/'));
  return new Response(await readFile(new URL('../dist/' + url.pathname.split('/').pop(), import.meta.url)));
};
test('rejects a stale but valid candidate response even if opportunities match', async () => {
  const request = url => url.pathname.endsWith('publication-candidates.json') ?
    Response.json({candidates:[],publication_enabled:false}) : serve(url);
  await assert.rejects(verifyPages({request, delays:[0]}), /saudilaw-publication-candidates.json expected/);
});
test('rechecks the entire set after propagation and requires the exact five files', async () => {
  let hits = 0;
  const request = url => ++hits === 1 ? new Response('pending', {status:404}) : serve(url);
  const checked = await verifyPages({request,delays:[0,1],pause:async()=>{}});
  assert.equal(hits,10);
  assert.equal(checked.length,5);
  assert.ok(checked.every(r => /^[a-f0-9]{64}$/.test(r.digest)));
});
test('only successful trusted main refreshes can hand off to the existing Pages job', async () => {
  const workflow = await readFile(new URL('../.github/workflows/deploy-pages.yml',import.meta.url),'utf8');
  assert.match(workflow,/workflow_run:\s+workflows: \[Prepare verified opportunity refresh\]\s+branches: \[main\]\s+types: \[completed\]/);
  assert.match(workflow,/workflow_run.conclusion == 'success'/);
  assert.match(workflow,/workflow_run.head_repository.full_name == github.repository/);
  assert.match(workflow,/ref: \$\{\{ github.sha \}\}/);
  assert.doesNotMatch(workflow,/download-artifact|workflow_run.head_sha|pull_request_target|schedule:/);
  assert.ok(workflow.indexOf('actions/deploy-pages@')>0);
  assert.ok(workflow.indexOf('node scripts/verify-pages.mjs')>workflow.indexOf('actions/deploy-pages@'));
});
