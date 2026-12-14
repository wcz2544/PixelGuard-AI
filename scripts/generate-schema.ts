import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { RunBatchSchema } from '../src/contracts.js';

const schemaPath = fileURLToPath(new URL('../schemas/runs.schema.json', import.meta.url));
const generated = `${JSON.stringify(z.toJSONSchema(RunBatchSchema), null, 2)}\n`;

if (process.argv.includes('--check')) {
  let existing: string | undefined;
  try {
    existing = readFileSync(schemaPath, 'utf8').replace(/\r\n/g, '\n');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (existing !== generated) {
    console.error('schemas/runs.schema.json 缺失或已漂移，请运行 npm.cmd run schema:generate。');
    process.exitCode = 1;
  } else {
    console.log('schemas/runs.schema.json 与 Zod 契约一致。');
  }
} else {
  mkdirSync(dirname(schemaPath), { recursive: true });
  writeFileSync(schemaPath, generated, 'utf8');
  console.log('已生成 schemas/runs.schema.json。');
}
