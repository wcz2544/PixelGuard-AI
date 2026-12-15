import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { RunBatchSchema } from '../contracts.js';
import type { RunBatch, RunStore } from '../contracts.js';

export class JsonRunStore implements RunStore {
  constructor(private readonly runsDir: string) {}

  private batchDir(batchId: string): string {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(batchId)) throw new Error('批次编号无效。');
    return resolve(this.runsDir, batchId);
  }

  async save(batch: RunBatch): Promise<void> {
    await saveRunBatch(this.batchDir(batch.batchId), batch);
  }

  async load(batchId: string): Promise<RunBatch> {
    return loadRunBatch(this.batchDir(batchId));
  }
}

export async function saveRunBatch(batchDir: string, batch: RunBatch): Promise<void> {
  const validated = RunBatchSchema.parse(batch);
  const path = join(batchDir, 'runs.json');
  await mkdir(batchDir, { recursive: true });
  const temporary = join(batchDir, randomUUID() + '.tmp');
  try {
    await writeFile(temporary, JSON.stringify(validated, null, 2) + '\n', 'utf8');
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function loadRunBatch(batchDir: string): Promise<RunBatch> {
  return RunBatchSchema.parse(JSON.parse(await readFile(join(batchDir, 'runs.json'), 'utf8')));
}
