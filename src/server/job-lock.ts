import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync, fsyncSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { assertMidsceneRunDir } from '../config.js';
import { ApiError } from './errors.js';

const Owner = z.strictObject({ pid: z.int().positive(), jobId: z.uuid().optional() });
const Intent = z.strictObject({ jobId: z.uuid(), startedAt: z.iso.datetime() });
const absent = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const busy = () => new ApiError(409, 'JOB_BUSY', '已有任务正在使用本机执行锁。');

function alive(pid: number) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; }
}

function read<T>(path: string, schema: z.ZodType<T>): T | undefined {
  try {
    if (!lstatSync(path).isFile()) throw new Error('任务锁记录必须为普通文件。');
    return schema.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) {
    if (!absent(error)) throw error;
  }
}

export class JobLock {
  readonly directory: string;
  private readonly file: string;
  private readonly intent: string;
  private readonly cleanup: string;

  constructor(directory?: string) {
    const local = process.env.LOCALAPPDATA;
    this.directory = directory ?? join(local && isAbsolute(local) ? local : join(homedir(), '.local', 'share'), 'PixelGuardAI', 'locks');
    assertMidsceneRunDir(this.directory);
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    this.file = join(this.directory, 'active-job.lock');
    this.intent = join(this.directory, 'real-intent.json');
    this.cleanup = join(this.directory, 'reclaim.lock');
  }

  status() {
    try {
      const owner = read(this.file, Owner);
      return { busy: !!owner && alive(owner.pid), owner: owner?.jobId };
    } catch { return { busy: true }; }
  }

  recovery() {
    try { return read(this.intent, Intent); }
    catch { throw new ApiError(409, 'RECOVERY_REQUIRED', '提交意图记录不可读，需要在本机核对后恢复。'); }
  }

  acquire(jobId?: string): () => void {
    let fd: number;
    try { fd = openSync(this.file, 'wx', 0o600); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      this.reclaim();
      try { fd = openSync(this.file, 'wx', 0o600); }
      catch (retry) {
        if ((retry as NodeJS.ErrnoException).code === 'EEXIST') throw busy();
        throw retry;
      }
    }
    try {
      writeFileSync(fd, JSON.stringify({ pid: process.pid, jobId }), 'utf8');
      fsyncSync(fd);
    } catch (error) {
      unlinkSync(this.file);
      throw error;
    } finally { closeSync(fd); }
    return () => unlinkSync(this.file);
  }

  private reclaim() {
    // The second exclusive file serializes stale-owner checks and prevents deleting a successor's lock.
    let guard: number;
    try { guard = openSync(this.cleanup, 'wx', 0o600); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw busy();
      throw error;
    }
    try {
      let owner: z.infer<typeof Owner> | undefined;
      try { owner = read(this.file, Owner); }
      catch { throw busy(); }
      if (owner && alive(owner.pid)) throw busy();
      if (owner) unlinkSync(this.file);
    } finally {
      closeSync(guard);
      unlinkSync(this.cleanup);
    }
  }

  beginReal(jobId: string) {
    if (this.recovery()) throw new ApiError(409, 'RECOVERY_REQUIRED', '请先核对上一次美图任务并确认恢复。');
    const fd = openSync(this.intent, 'wx', 0o600);
    try {
      writeFileSync(fd, JSON.stringify({ jobId, startedAt: new Date().toISOString() }), 'utf8');
      fsyncSync(fd);
    } finally { closeSync(fd); }
  }

  confirmReal(jobId: string) {
    if (this.recovery()?.jobId !== jobId) throw new ApiError(409, 'RECOVERY_CHANGED', '待确认的美图任务已变化。');
    unlinkSync(this.intent);
  }
}
