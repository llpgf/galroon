import { useTranslation } from 'react-i18next';
import { bytes, type Job } from '../../core/api';
import { JOB_NUMBERS, numberWords } from './jobs';
import { TaskMessages } from './TaskMessages';

/** Everything recorded about one task, for when the one-line summary isn't enough. */
export function JobDetails({ job }: { job: Job }) {
  const { t, i18n } = useTranslation();
  const words = (key: string, count: number) => numberWords(t, key, count, i18n.language);
  const counted = JOB_NUMBERS.filter(key => job.summary?.[key]);
  return (
    <>
      <ul className="job-numbers">
        {job.processed > 0 && (
          <li>{words(job.kind === 'match' ? 'jobResources' : 'jobChecked', job.processed)}</li>
        )}
        {job.bytes > 0 && (
          <li>{t(job.kind === 'scan' ? 'jobSize_scan' : 'jobSize_work', { size: bytes(job.bytes) })}</li>
        )}
        {counted.map(key => (
          <li key={key}>{words('jobSummary_' + key, job.summary![key])}</li>
        ))}
        {job.automatic && <li>{t('jobAutomatic')}</li>}
        {!counted.includes('failed') && job.errors > 0 && <li>{words('jobSummary_failed', job.errors)}</li>}
      </ul>
      {['scan', 'match'].includes(job.kind) && !job.summary && <p>{t('jobSummaryMissing')}</p>}
      {(job.state !== 'completed' || job.errors > 0) && (
        <TaskMessages activity={job.current_path} message={job.message} state={job.state} />
      )}
      <p className="path">
        {t('timelineJob')} {job.id}
      </p>
    </>
  );
}
