import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ZodType } from 'zod';

export class RevisionConflict extends Error {}

export async function readSidecar<T>(path: string, schema: ZodType<T>): Promise<T | undefined> {
  try {
    if (!(await lstat(path)).isFile()) throw new Error('侧车记录必须为普通文件。');
    return schema.parse(JSON.parse(await readFile(path, 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

export async function writeSidecar(path: string, data: unknown): Promise<void> {
  await writeAtomicText(path, JSON.stringify(data, null, 2) + '\n');
}

export async function writeAtomicText(path: string, data: string): Promise<void> {
  const directory = dirname(path);
  await mkdir(directory, { recursive: true });
  const temporary = join(directory, randomUUID() + '.tmp');
  try {
    await writeFile(temporary, data, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}
