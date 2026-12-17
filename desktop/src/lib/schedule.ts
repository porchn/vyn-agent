export type Job = {
  id: string; task: string; session: string; context: string; title: string;
  due: number; interval: number; left: number;
};

export function dueJob(jobs: Job[], now: number, session: string, context: string, busy: boolean) {
  if (busy) return;
  return jobs.find(j => j.session === session && j.context === context && j.due <= now
    && now - j.due < 3600000 && j.left > 0);
}

export function consume(jobs: Job[], job: Job, now: number): Job[] {
  const rest = jobs.filter(j => j.id !== job.id);
  if (job.left > 1 && job.interval >= 60000)
    rest.push({...job, left:job.left-1, due: now+job.interval});
  return rest.sort((a,b)=>a.due-b.due);
}
