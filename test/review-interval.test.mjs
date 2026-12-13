import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {interval} from '../scripts/check-review-interval.mjs';
import {whiteCaseTransport} from '../scripts/pipeline/transport.mjs';
import {WHITE_CASE} from '../scripts/pipeline/catalogue.mjs';

test('the public renewal interval and gap signal respect the 12-hour review limit',()=>{
  const feed={generatedAt:'2026-12-10T03:16:51.950Z',expiresAt:'2026-12-10T15:16:51.950Z'};
  const end=Date.parse(feed.expiresAt);
  assert.match(interval(feed,Date.parse('2026-12-10T23:00:09Z')).message,/7\.72 hours/);
  assert.equal(interval(feed,end-1).warning,false);
  assert.equal(interval(feed,end).warning,true);
  assert.equal(interval(feed,end-13*3600000).warning,true);
  assert.equal(interval({...feed,expiresAt:'2026-12-11T23:00:09Z'},end).warning,true);
  const y=readFileSync(new URL('../.github/workflows/refresh-opportunities.yml',import.meta.url),'utf8');
  assert.deepEqual(y.match(/- cron:.*/g),["- cron: '17 */3 * * *'"]);
  assert.ok(y.includes('node scripts/check-review-interval.mjs'));
});
test('candidate and coverage share an exact two-page transport with no retry on denial',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    calls.push(url);
    assert.equal(opts.redirect,'manual');
    assert.equal(opts.credentials,'omit');
    return {url,status:403,headers:new Headers()};
  });
  const read=whiteCaseTransport(),r=WHITE_CASE.reviewedRecord;
  assert.equal((await read('https://example.org/')).error,'url_not_allowed');
  for(const url of [r.source_url,r.firm_careers_url,r.firm_careers_url])assert.equal((await read(url)).status,403);
  assert.deepEqual(calls,[r.source_url,r.firm_careers_url]);
});
