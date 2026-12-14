import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { RunBatchSchema } from '../contracts.js';
import type { RunBatch, RunStore } from '../contracts.js';

export class JsonRunStore implements RunStore {
  constructor(private readonly runsDir: string) {}

  private filePath(batchId: string): string {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(batchId)) throw new Error('批次编号无效。');
    return resolve(this.runsDir, batchId, 'runs.json');
  }

  async save(batch: RunBatch): Promise<void> {
    const validated = RunBatchSchema.parse(batch);
    const path = this.filePath(validated.batchId);
    const directory = dirname(path);
    await mkdir(directory, { recursive: true });
    const temporary = join(directory, randomUUID() + '.tmp');
    try {
      await writeFile(temporary, JSON.stringify(validated, null, 2) + '\n', 'utf8');
      await rename(temporary, path);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  async load(batchId: string): Promise<RunBatch> {
    return RunBatchSchema.parse(JSON.parse(await readFile(this.filePath(batchId), 'utf8')));
  }
}
