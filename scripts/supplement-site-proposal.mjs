// Read the existing runner's evidence only. Never edit a published feed, change
// the catalogue, clear a hold in an owner feed or start another source request.
import {readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {canonical,semanticRecord,timestamp} from '../contracts/reviewed-content.mjs';
import {validateSourceCoverage} from '../contracts/source-coverage.mjs';
import {validateOwnerJobFeed} from '../contracts/owner-job.mjs';
import {validateOwnerBundleFeed} from '../contracts/owner-bundle.mjs';
import {SOURCE_COVERAGE_CATALOGUE as catalogue,SOURCE_COVERAGE_DISPOSITIONS as reviewedDispositions} from './pipeline/coverage-catalogue.mjs';
import {WHITE_CASE} from './pipeline/catalogue.mjs';
import {supportsSegal} from './segal-verification.mjs';
import {writeProposal} from './reverify-opportunities.mjs';

const single = rows => rows.length === 1 ? rows[0] : null;
const same = (a,b) => canonical(a) === canonical(b);
const sha = value => /^[a-f0-9]{64}$/.test(value ?? '');

export function supplementProposal({original,feed,report,coverage,jobs,bundles,bundleReport},env,now) {
  const {GITHUB_SHA:commit,GITHUB_RUN_ID:id,GITHUB_RUN_ATTEMPT:attempt}=env;
  if (!commit || !id || !attempt || [report,bundleReport].some(r=>
    r.workflowSourceCommit!==commit || r.runId!==id || r.attempt!==attempt) ||
    bundleReport.feedSha256!==bundles.sha256 || bundleReport.publicationEnabled!==false ||
    feed.verification_window_hours!==168 || original.verification_window_hours!==168) throw Error('proposal_run_mismatch');
  validateSourceCoverage(coverage,{catalogue,reviewedDispositions,now});
  validateOwnerJobFeed(jobs,{now});
  validateOwnerBundleFeed(bundles,{now});
  const start=timestamp(report.checked_at);
  const current = at => timestamp(at)>=start && timestamp(at)<=now && now-timestamp(at)<=300000;
  const result=structuredClone({feed,report});
  // Every supporting feed follows the initial check in this serialized run.
  // An old checkout must not be used even when its envelope is still valid.
  if (start>now || now-start>20*60000 || !current(coverage.generated_at) ||
      !current(jobs.generatedAt) || !current(bundles.generatedAt)) return result;
  for (const entry of catalogue.filter(e=>supportsSegal(e)||e.id===WHITE_CASE.id)) {
    const find = rows => single(rows.filter(r=>r.id===entry.id));
    const prior=find(original.records), record=find(result.feed.records), check=find(result.report.checks);
    // Status is part of the reviewed semantics. Even a fully verified source
    // must not reopen an expired, closed or manually held record.
    if (!prior || !record || !check || !same(semanticRecord(prior),entry.record) ||
        !same({...semanticRecord(record),status:prior.status},entry.record) ||
        (prior.review_due_at??null)!==entry.editorialCutoffAt ||
        (record.review_due_at??null)!==entry.editorialCutoffAt ||
        (entry.editorialCutoffAt && timestamp(entry.editorialCutoffAt)<=now) ||
        [prior.last_verified_at,prior.last_reviewed_at,prior.application_check?.checked_at].some(t=>timestamp(t)>start) ||
        check.checked_at!==report.checked_at || check.retained_status || check.http_status!==200 ||
        check.source_url!==prior.source_url || check.final_url!==prior.source_url || !sha(check.response_body_sha256)) continue;
    const observed=find(coverage.entries);
    const segal=supportsSegal(entry);
    const owner=single((segal?jobs.jobs:bundles.bundles.flatMap(b=>b.members)).filter(x=>x.job.id===entry.id));
    if (owner?.sourceStatus!=='verified'||owner.applicationResult!==entry.applicationResult||
        owner.job.sourceIdentity.roleTitleEn!==prior.role_title||owner.job.sourceIdentity.locationEn!==prior.location||
        owner.job.editorialCutoffAt!==entry.editorialCutoffAt||owner.proofs.length!==2||!owner.proofs.every(p=>p.status===200&&current(p.checkedAt))) continue;
    let proofs,reason;
    if (segal) {
      if (check.outcome!=='manual_review'||!same(prior,record)||observed.source_status!=='verified'||
          !observed.proofs.every(p=>p.status===200&&current(p.checkedAt)&&owner.proofs.some(other=>
            same({...other,checkedAt:p.checkedAt},p)))) continue;
      proofs=observed.proofs.map(p=>({request_url:p.url,final_url:p.finalUrl,status:p.status,
        checked_at:p.checkedAt,body_sha256:p.bodySha256,body_bytes:p.bodyBytes}));
      reason='Two browser checks agreed on the Riyadh Student Intern vacancy SG-JOB-2026-0002 and its selected application form, backlink, upload and submit controls. No application was submitted.';
    } else {
      // Only an unavailable article is recoverable here. Changed content,
      // another programme, an uncertain application or a closed row wins.
      const first=single(check.evidence??[]), second=bundleReport.siteTrainee;
      if (check.outcome!=='verification_pending'||record.status!=='verification_pending'||
          first?.status!==403||first.request_url!==prior.firm_careers_url||first.final_url!==prior.firm_careers_url||
          (observed.source_status!=='verified'&&observed.reason!=='retrieval_or_receipt_failed')||
          !second?.ok||second.application_result!==entry.applicationResult||
          second.review_due_at!==entry.editorialCutoffAt||!current(second.checked_at)||
          second.evidence?.length!==2||!entry.sources.every(s=>second.evidence.some(p=>
            p.request_url===s.url&&p.final_url===s.url&&p.status===200&&sha(p.body_sha256)&&
            p.checked_at===second.checked_at&&p.body_bytes>0&&p.body_bytes<=2000000&&
            owner.proofs.some(o=>o.url===s.url&&o.finalUrl===s.url&&o.kind==='http_visible_text'&&
              bundleReport.evidence.some(e=>e.jobId===entry.id&&e.url===o.url&&e.finalUrl===o.finalUrl&&
                e.status===200&&timestamp(e.checkedAt)>=timestamp(second.checked_at)&&timestamp(e.checkedAt)<=timestamp(o.checkedAt)&&
                e.bodySha256===o.bodySha256&&e.rawBodySha256===p.body_sha256&&e.rawBodyBytes===p.body_bytes))))) continue;
      proofs=second.evidence;
      reason='The first eligibility request returned HTTP 403. The independent programme check confirmed the full reviewed Saudi trainee article, March 2027 intake, 8 January 2027 deadline and public email entry. No login or submission was tested.';
    }
    const source=proofs.find(p=>p.request_url===(segal?prior.source_url:prior.firm_careers_url));
    const application=proofs.find(p=>p.request_url===prior.application_url);
    Object.assign(record,{status:prior.status,last_verified_at:source.checked_at,last_reviewed_at:new Date(Math.max(...owner.proofs.map(p=>timestamp(p.checkedAt)))).toISOString(),
      provenance_notes:reason,availability_note:null,
      application_check:{checked_at:application.checked_at,result:entry.applicationResult,note:reason}});
    Object.assign(check,{initial_attempt:structuredClone(check),outcome:'verified',result:entry.applicationResult,
      applied:true,reason,evidence:[...(check.evidence??[]),...proofs],checked_at:source.checked_at});
    result.feed.generated_at=new Date(now).toISOString();
  }
  return result;
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const temp=process.argv[2], dir=join(temp,'source-check');
  const read=async path=>JSON.parse(await readFile(path,'utf8'));
  const input={original:await read('dist/opportunities.json'),feed:await read(join(dir,'proposed-opportunities.json')),
    report:await read(join(dir,'source-check.json')),coverage:await read('dist/saudilaw-source-coverage.json'),
    jobs:await read('dist/saudilaw-owner-jobs.json'),bundles:await read('dist/saudilaw-owner-bundles.json'),
    bundleReport:await read(join(temp,'owner-bundles/owner-bundle-check.json'))};
  await writeProposal(supplementProposal(input,process.env,Date.now()),dir);
}
