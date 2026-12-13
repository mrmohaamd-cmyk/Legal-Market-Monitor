import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {supplementProposal} from '../scripts/supplement-site-proposal.mjs';
import {reportMarkdown} from '../scripts/reverify-opportunities.mjs';
import {SOURCE_COVERAGE_CATALOGUE as catalogue,SOURCE_COVERAGE_DISPOSITIONS as reviewedDispositions} from '../scripts/pipeline/coverage-catalogue.mjs';
import {compileSourceCoverage,sourceCoverageTuple} from '../contracts/source-coverage.mjs';
import {OWNER_BUNDLE_FEED_SCHEMA} from '../contracts/owner-bundle.mjs';
import {OWNER_JOB_FEED_SCHEMA,ownerJobRecord,recordHashes} from '../contracts/owner-job.mjs';
import {WHITE_CASE_IDENTITY_PROFILE,WHITE_CASE_PROGRAMMES} from '../contracts/white-case-identity.mjs';
import {digest} from '../contracts/reviewed-content.mjs';
import {bundleFixture} from './owner-bundle-fixture.mjs';
import {producerFixture} from './owner-job-producer-fixture.mjs';

const now=Date.parse('2026-12-13T13:20:24Z'),at=seconds=>new Date(now+seconds*1000).toISOString();
const env={GITHUB_SHA:'a'.repeat(40),GITHUB_RUN_ID:'100',GITHUB_RUN_ATTEMPT:'1'};
const run={workflowSourceCommit:env.GITHUB_SHA,runId:'100',attempt:'1'};
const [wc,,segal]=catalogue;
const seal=payload=>({...payload,sha256:digest(payload)});
const evidence=(url,kind,i)=>({url,finalUrl:url,status:200,kind,checkedAt:at(-4+i),bodyBytes:123,bodySha256:digest(url)});
const good=(job,proofs)=>({job,sourceStatus:'verified',reason:null,checkedAt:at(-4),expiresAt:at(600),applicationResult:job.applicationResult,proofs});
const hold=job=>({job,sourceStatus:'attention_required',reason:'source_unavailable',checkedAt:null,expiresAt:null,applicationResult:null,proofs:[]});

function makeJob(job,e) {
  const w=e===wc,profile=WHITE_CASE_PROGRAMMES[e.id];
  job.id=e.id;job.sourceIdentity.roleTitleEn=e.record.role_title;
  job.employerKey=w?'white-case':'segal';
  if(w){
    job.identityEvidenceProfile=WHITE_CASE_IDENTITY_PROFILE;
    job.context.reviewContext.suppressed=true;
    job.weekly.deadline={date:'2027-01-08',at:null,time_zone:null,published:true};
  } else job.weekly.employer={ar:'سجال للمحاماة',en:'Segal Law Firm'};
  job.weekly.source_url=w?e.record.firm_careers_url:e.record.source_url;
  job.weekly.application_url=e.record.application_url;
  job.editorialCutoffAt=e.editorialCutoffAt;
  job.applicationResult=e.applicationResult;
  job.context.opportunityIdentity=recordHashes(ownerJobRecord(job)).identityHash;
  job.context.evidence[0].url=job.weekly.source_url;
  const proofs=[job.weekly.source_url,job.weekly.application_url].map((url,i)=>evidence(url,w?'http_visible_text':'browser_dom',i));
  job.sources=proofs.map(({url,kind,bodyBytes,bodySha256},i)=>({url,kind,bodyBytes,bodySha256,role:i?'application':w?'programme':'vacancy',
    requiredText:w?(i?[profile.applicationText]:[profile.programmeHeading,'Riyadh']):['Student Intern']}));
  return good(job,proofs);
}

function fixture(){
  const records=[wc,segal].map(e=>({...e.record,review_due_at:e.editorialCutoffAt,last_reviewed_at:at(-5000),last_verified_at:at(-5000),application_check:{checked_at:at(-5000)}}));
  const original={generated_at:at(-5000),verification_window_hours:168,records};
  const feed=structuredClone(original);feed.records[0].status='verification_pending';
  const checks=records.map(r=>({id:r.id,checked_at:at(-60),http_status:200,source_url:r.source_url,final_url:r.source_url,response_body_sha256:digest(r.id),outcome:'manual_review'}));
  Object.assign(checks[0],{outcome:'verification_pending',evidence:[{request_url:wc.record.firm_careers_url,final_url:wc.record.firm_careers_url,status:403}]});
  const report={...run,checked_at:at(-60),checks,verification_window_hours:168};
  const generated={generatedAt:at(-2),expiresAt:at(600),publicationEnabled:false};
  const student=makeJob(producerFixture().job,segal);
  const jobs=seal({...generated,schema:OWNER_JOB_FEED_SCHEMA,jobs:[student]});
  const {jobs:members,...bundle}=bundleFixture().bundles[0];
  const trainee=makeJob(members[0],wc);
  const bundles=seal({...generated,schema:OWNER_BUNDLE_FEED_SCHEMA,bundles:[{...bundle,members:[trainee,...members.slice(1).map(hold)]}]});
  const observations={[wc.id]:{status:'attention_required',reason:'retrieval_or_receipt_failed'},
    [segal.id]:{status:'verified',semanticSha256:sourceCoverageTuple(segal).semanticSha256,checkedAt:at(-10),applicationResult:'form_available',
      proofs:student.proofs.map((p,i)=>({...p,checkedAt:at(-10+i)}))}};
  const coverage=compileSourceCoverage({catalogue,observations,reviewedDispositions,now:now-8000});
  const siteTrainee={ok:true,application_result:wc.applicationResult,review_due_at:wc.editorialCutoffAt,checked_at:at(-5),
    evidence:trainee.proofs.map(p=>({request_url:p.url,final_url:p.url,body_sha256:digest('raw'+p.url),body_bytes:100,status:200,checked_at:at(-5)}))};
  const evidenceRows=trainee.proofs.map(p=>({...p,checkedAt:at(-4.5),jobId:wc.id,rawBodySha256:digest('raw'+p.url),rawBodyBytes:100}));
  const bundleReport={...run,feedSha256:bundles.sha256,publicationEnabled:false,siteTrainee,evidence:evidenceRows};
  return {original,feed,report,jobs,bundles,coverage,bundleReport};
}

test('same-run matching checks supplement the draft and preserve the failed attempt and original clocks',()=>{
  const f=fixture(),original=structuredClone(f),out=supplementProposal(f,env,now);
  assert.deepEqual(f,original);
  assert.deepEqual(out.feed.records.map(r=>r.status),['open','open']);
  assert.deepEqual(out.feed.records.map(r=>r.last_verified_at),[at(-5),at(-10)]);
  assert.equal(out.feed.records[1].application_check.checked_at,at(-9));
  assert.deepEqual(out.report.checks[0].initial_attempt,f.report.checks[0]);
  assert.match(reportMarkdown(out.report),/HTTP 403/);
  assert.equal(out.feed.records[0].review_due_at,wc.editorialCutoffAt);
});

test('changed article, closed row, other URL, mismatched raw proof and stale checks cannot authorize a renewal',()=>{
  for(const change of [
    f=>f.report.checks[0].evidence[0].status=200,
    f=>f.report.checks[0].outcome='closed',
    f=>f.bundleReport.siteTrainee.evidence[1].request_url='https://example.org/',
    f=>f.bundleReport.evidence[0].rawBodySha256=digest('another article'),
    f=>f.bundleReport.siteTrainee.ok=false,
    f=>f.bundleReport.siteTrainee.checked_at=at(-70),
    f=>f.original.records[0].status='expired',
    f=>f.feed.records[0].review_due_at=at(60),
  ]){
    const f=fixture();change(f);
    assert.deepEqual(supplementProposal(f,env,now).feed.records[0],f.feed.records[0]);
  }
  const f=fixture();
  assert.deepEqual(supplementProposal(f,env,now+300000).feed,f.feed);
});

test('Segal needs both selected-role checks, unchanged semantics and a successful source',()=>{
  for(const change of [
    f=>f.report.checks[1].http_status=404,
    f=>f.original.records[1].role_title='Associate',
    f=>{const {sha256,...payload}=f.coverage;payload.entries[2].proofs[1].bodySha256=digest('different form');f.coverage=seal(payload);},
    f=>{const {sha256,...payload}=f.jobs;payload.jobs=[];f.jobs=seal(payload);},
    f=>f.original.records.push(f.original.records[1]),
  ]){
    const f=fixture();change(f);
    assert.deepEqual(supplementProposal(f,env,now).feed.records[1],f.feed.records[1]);
  }
});

test('the proposal rejects other attempts, tampered feeds and expired receipts before use',()=>{
  const f=fixture();
  assert.throws(()=>supplementProposal(f,{...env,GITHUB_RUN_ATTEMPT:'2'},now),/proposal_run_mismatch/);
  assert.throws(()=>supplementProposal(f,env,now+600000),/expired|fresh/);
  f.jobs.jobs[0].proofs[0].checkedAt=at(100);
  assert.throws(()=>supplementProposal(f,env,now),/integrity/);
  const y=readFileSync(new URL('../.github/workflows/refresh-opportunities.yml',import.meta.url),'utf8');
  const step=y.indexOf('node scripts/supplement-site-proposal.mjs');
  assert.ok(step>y.indexOf('node scripts/publish-owner-bundles.mjs') && step<y.indexOf('cp "$RUNNER_TEMP/source-check/proposed-opportunities.json"'));
});
