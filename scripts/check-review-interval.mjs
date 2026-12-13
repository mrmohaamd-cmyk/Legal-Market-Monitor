// Observe only the two owner feed envelopes before the existing producer runs.
// Record eligibility, approval and the editor's seven-day window remain separate.
import {readFile,appendFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const hour = 3600000;
export function interval({generatedAt,expiresAt},now) {
  const start=Date.parse(generatedAt),end=Date.parse(expiresAt);
  if (!Number.isFinite(start)||!Number.isFinite(end)||start>now||end<=start||end-start>12*hour) {
    return {warning:true,message:'Previous review window unavailable or invalid'};
  }
  const delta=((now-end)/hour).toFixed(2);
  return {warning:now>=end,message:now>=end ?
    'Previous envelope expired '+delta+' hours before this check' :
    'Previous envelope expires at '+expiresAt};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const now=Date.now();
  const summary=['### Owner review intervals','Measured before collection at '+new Date(now).toISOString()+'. Individual holds and approvals are separate.'];
  for(const kind of ['jobs','bundles']){
    const feed=JSON.parse(await readFile(new URL('../dist/saudilaw-owner-'+kind+'.json',import.meta.url),'utf8'));
    const {warning,message}=interval(feed,now);
    const note=kind+' — '+message;
    summary.push('- '+note);
    console.log((warning?'::warning::':'')+note);
  }
  if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,summary.join('\n')+'\n');
}
