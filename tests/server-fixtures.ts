import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Mode, RunBatch, RunRecord } from '../src/contracts.js';
import { saveRunBatch } from '../src/storage/json-store.js';
import { goodScores } from './mock-openai.js';

const source = fileURLToPath(new URL('../lab/assets/', import.meta.url));

export async function seedV1(runsDir: string, batchId = 'v1-history', mode: Mode = 'demo') {
  const directory = join(runsDir, batchId);
  await mkdir(join(directory, 'images'), { recursive: true });
  const createdAt = new Date(Date.now() - 86_400_000).toISOString();
  const target = mode === 'real' ? 'meitu' : 'lab';
  const caseId = mode === 'real' ? 'MT-01' : 'LAB-01';
  const first: RunRecord = {
    schemaVersion: '1.0.0', runId: batchId + '-first', caseId, attempt: 1, mode, target, startedAt: createdAt, durationMs: 1900,
    input: { prompt: '保持商品的单侧杯柄。', imagePath: 'images/input.png' },
    execution: { status: 'SUCCESS' }, output: { image: { path: 'images/good.png', captureMethod: 'lab_asset' } },
    judge: { source: 'replay', model: 'offline-replay-v1', rubricVersion: '1.0', status: 'SUCCESS',
      scores: goodScores, verdict: 'PASS', defects: [], summary: '历史批次有效。' },
  };
  const timeout: RunRecord = {
    ...first, runId: batchId + '-timeout', caseId: mode === 'real' ? 'MT-02' : 'LAB-04',
    input: { ...first.input },
    execution: { status: 'TIMEOUT' }, output: { image: null },
    judge: { ...first.judge, status: 'SKIPPED', scores: null, verdict: 'UNJUDGED' },
  };
  const batch: RunBatch = { schemaVersion: '1.0.0', batchId, mode, target, createdAt, records: [first, timeout] };
  await Promise.all(['input.png', 'good.png'].map((name) => copyFile(join(source, name), join(directory, 'images', name))));
  await saveRunBatch(directory, batch);
  return { batch, first, timeout, directory };
}
