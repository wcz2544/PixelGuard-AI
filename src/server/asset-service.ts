import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { assertMidsceneRunDir } from '../config.js';
import { writeAtomicText } from '../storage/sidecar.js';
import type { IndexedRun } from './history-index.js';

export const assetKinds = ['input', 'reference', 'output'] as const;
export type AssetKind = typeof assetKinds[number];

const mime: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
};

export function isInside(root: string, file: string): boolean {
  const path = relative(root, file);
  return !!path && !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep);
}

function containedFile(root: string, candidate: string) {
  try {
    if (!lstatSync(root).isDirectory() || realpathSync(root) !== root || !isInside(root, candidate)) return;
    // Check the final path too, even when the record contains a lexically valid relative path.
    const file = realpathSync(candidate);
    if (isInside(root, file) && statSync(file).isFile()) return file;
  } catch { /* Missing or inaccessible resource. */ }
}

export class AssetService {
  constructor(private readonly externalReplayDir: string | undefined, private readonly unsafeReplay: (text: string) => boolean) {}

  resolveRunAsset({ entry, record }: IndexedRun, kind: AssetKind) {
    const path = kind === 'input' ? record.input.imagePath : kind === 'reference' ? record.input.referenceImagePath : record.output.image?.path;
    if (!path || !/^(?:\.\/)?images[\\/][A-Za-z0-9_-]+\.(?:png|jpe?g|webp)$/i.test(path)) return;
    const root = join(entry.directory, 'images');
    const file = containedFile(root, resolve(entry.directory, path.replaceAll('\\', '/')));
    const contentType = file && mime[extname(file).toLowerCase()];
    if (file && contentType) return { file, contentType };
  }

  replayPath({ entry, record }: IndexedRun) {
    const replays = join(entry.directory, 'replays');
    const local = containedFile(replays, join(replays, record.caseId + '-midscene.html'));
    if (local && extname(local).toLowerCase() === '.html') return local;
    const external = record.midsceneReportPath;
    if (!this.externalReplayDir || !external || !isAbsolute(external) ||
        /^[\\/]{2}/.test(external) || extname(external).toLowerCase() !== '.html') return;
    try {
      assertMidsceneRunDir(this.externalReplayDir);
      const root = realpathSync(this.externalReplayDir);
      const file = containedFile(root, resolve(external));
      if (file && extname(file).toLowerCase() === '.html') return file;
    } catch { /* An untrusted or unavailable configured report directory. */ }
  }

  async resolveRunReplay(run: IndexedRun) {
    const file = this.replayPath(run);
    if (!file || statSync(file).size > 48 * 1024 * 1024) return;
    const html = readFileSync(file, 'utf8');
    if (!/^\s*(?:<!doctype\s+html\b|<html\b)/i.test(html) || this.unsafeReplay(html)) return;
    const local = join(run.entry.directory, 'replays');
    if (!isInside(local, file)) {
      try {
        await mkdir(local, { recursive: true });
        if (!lstatSync(local).isDirectory() || realpathSync(local) !== local) return;
        await writeAtomicText(join(local, run.record.caseId + '-midscene.html'), html);
      } catch { return; }
    }
    return html;
  }
}
