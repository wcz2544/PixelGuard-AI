import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { ApiClient, JobEvent, JobSnapshot } from '../../../src/shared/web-contracts.js';
import { jobIsActive } from '../../../src/shared/job-state.js';

interface Workspace {
  api: ApiClient;
  version: number;
  refresh: () => void;
  job: JobSnapshot | null;
  events: JobEvent[];
  follow: (job: JobSnapshot) => void;
  reset: () => Promise<void>;
}
const Context = createContext<Workspace | null>(null);

export function WorkspaceProvider({ api, children }: { api: ApiClient; children: ReactNode }) {
  const [version, setVersion] = useState(0);
  const [job, setJob] = useState<JobSnapshot | null>(null);
  const [events, setEvents] = useState<JobEvent[]>([]);
  const jobId = job?.jobId;
  const refresh = () => setVersion((value) => value + 1);

  useEffect(() => {
    let live = true;
    void api.getActiveJob().then((active) => { if (live && active) setJob((current) => current ?? active); }, () => {});
    const update = (event: StorageEvent) => { if (event.key?.startsWith('pixelguard.web.mock')) refresh(); };
    window.addEventListener('storage', update);
    return () => { live = false; window.removeEventListener('storage', update); };
  }, [api]);

  useEffect(() => {
    setEvents([]);
    if (!jobId) return;
    return api.subscribeJob(jobId, (event) => {
      setEvents((current) => [...current, event]);
      follow(event.snapshot);
    }, 0, follow);
  }, [api, jobId]);

  async function reset() {
    await api.resetDemoData?.();
    setJob(null);
    refresh();
  }

  function follow(snapshot: JobSnapshot) {
    setJob((current) => {
      if (current?.jobId !== snapshot.jobId) return snapshot;
      if (!jobIsActive(current) && jobIsActive(snapshot)) return current;
      return { ...snapshot, stopRequested: snapshot.stopRequested || current.stopRequested };
    });
    if (!jobIsActive(snapshot)) refresh();
  }

  return <Context.Provider value={{ api, version, refresh, job, events, follow, reset }}>{children}</Context.Provider>;
}

export function useWorkspace() {
  const workspace = useContext(Context);
  if (!workspace) throw new Error('WorkspaceProvider missing');
  return workspace;
}

export function useData<T>(loader: () => Promise<T>, dependencies: readonly unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  useEffect(() => {
    let live = true;
    void loader().then((data) => { if (live) setState({ data }); }, (error: Error) => {
      if (live) setState({ error: error.message });
    });
    return () => { live = false; };
  }, dependencies);
  return state;
}
