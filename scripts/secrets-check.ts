import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

interface Finding {
  filePath: string;
  line: number;
  rule: string;
}

const tokenPatterns = [
  { rule: 'SK_TOKEN', pattern: /sk-[A-Za-z0-9._-]{16,}/g },
  { rule: 'BEARER_TOKEN', pattern: /\bBearer\s+[A-Za-z0-9._-]{20,}/gi },
  // 拆开签名，门禁扫描已暂存的脚本时不会命中自身源码。
  { rule: 'PRIVATE_KEY', pattern: new RegExp('-----' + 'BEGIN [A-Z0-9 ]*PRIVATE ' + 'KEY-----', 'g') },
];

const placeholders = new Set(['', 'replace_me', 'your_api_key_here', '<your-api-key>']);

export function isForbiddenPath(filePath: string): boolean {
  const parts = filePath.toLowerCase().split(/[\\/]/);
  const name = parts.at(-1) ?? '';
  const forbiddenDirectory = /^(?:\.auth|\.auth-state|browser-profile|runs|midscene_run)$/;

  return parts.slice(0, -1).some((part) => forbiddenDirectory.test(part))
    || ((name === '.env' || name.startsWith('.env.')) && name !== '.env.example')
    || /(?:storagestate|cookies).*\.json$/.test(name)
    || /^(?:storagestate|cookies)(?:\.txt)?$/.test(name)
    || /\.(?:har|pem|key)$/.test(name);
}

export function scanContentForSecrets(filePath: string, content: string): Finding[] {
  const findings: Finding[] = [];
  const add = (line: number, rule: string) => findings.push({ filePath, line, rule });
  const lineAt = (offset: number) => content.slice(0, offset).split('\n').length;

  for (const { rule, pattern } of tokenPatterns) {
    for (const match of content.matchAll(pattern)) {
      add(lineAt(match.index), rule);
    }
  }

  for (const match of content.matchAll(/^[\t ]*(?:export[\t ]+)?(?:[A-Z0-9_]*_)?API_KEY[\t ]*=[\t ]*([^\r\n]*)/gim)) {
    const assignment = match[1]?.trim() ?? '';
    const value = assignment.match(/^(?:"([^"]*)"|'([^']*)'|([^\s#]+))/);
    const key = (value?.[1] ?? value?.[2] ?? value?.[3] ?? '').trim();
    if (!placeholders.has(key.toLowerCase())) add(lineAt(match.index), 'API_KEY_ASSIGNMENT');
  }

  const cookies = new RegExp('"cook' + 'ies"\\s*:\\s*\\[').exec(content);
  const origins = new RegExp('"ori' + 'gins"\\s*:\\s*\\[').exec(content);
  if (cookies && origins) {
    add(lineAt(Math.min(cookies.index, origins.index)), 'PLAYWRIGHT_STORAGE_STATE');
  }
  const cookieHeader = /(?:^|[\s"'({,])(?:set-)?cookie["']?\s*:\s*["']?[\w.$-]+=[^\s;"']+/gim;
  for (const match of content.matchAll(cookieHeader)) add(lineAt(match.index), 'COOKIE_HEADER');
  const cookieJar = /^# Netscape HTTP Cookie File\b/m.exec(content);
  if (cookieJar) add(lineAt(cookieJar.index), 'COOKIE_JAR');

  return findings;
}

function formatFinding({ filePath, line, rule }: Finding): string {
  const path = scanContentForSecrets(filePath, filePath).length
    ? '[敏感路径已隐藏]'
    : filePath;
  return JSON.stringify(path).slice(1, -1) + ':' + line + ' [' + rule + ']';
}

function git(repoRoot: string, args: string[]): string | undefined {
  const result = spawnSync('git', ['--no-replace-objects', ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
  });
  return result.status === 0 ? result.stdout : undefined;
}

function inspectWorktree(repoRoot: string, filePath: string): Finding[] {
  const absolutePath = resolve(repoRoot, filePath);
  try {
    const parent = relative(repoRoot, realpathSync(dirname(absolutePath)));
    if (isAbsolute(parent) || parent === '..' || parent.startsWith('..' + sep)) {
      return [{ filePath, line: 1, rule: 'WORKTREE_OUTSIDE_REPO' }];
    }
    const stat = lstatSync(absolutePath);
    if (stat.isSymbolicLink()) {
      return scanContentForSecrets(filePath, readlinkSync(absolutePath, 'utf8'));
    }
    if (stat.isFile()) {
      return scanContentForSecrets(filePath, readFileSync(absolutePath, 'utf8'));
    }
    return [{ filePath, line: 1, rule: 'WORKTREE_UNREADABLE' }];
  } catch (error) {
    // 工作树中已删除的文件仍由索引检查覆盖。
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    return [{ filePath, line: 1, rule: 'WORKTREE_UNREADABLE' }];
  }
}

function inspectHistory(repoRoot: string): Finding[] {
  const shallow = git(repoRoot, ['rev-parse', '--is-shallow-repository'])?.trim();
  if (shallow !== 'false') {
    return [{ filePath: '.', line: 1, rule: shallow === 'true' ? 'GIT_HISTORY_SHALLOW' : 'GIT_HISTORY_UNAVAILABLE' }];
  }
  const revisions = git(repoRoot, ['rev-list', '--all']);
  if (revisions === undefined) return [{ filePath: '.', line: 1, rule: 'GIT_HISTORY_UNAVAILABLE' }];

  const findings: Finding[] = [];
  const checkedPaths = new Map<string, Set<string>>();
  const checkedBlobs = new Map<string, Finding[]>();
  for (const commit of revisions.trim().split(/\s+/).filter(Boolean)) {
    // 枚举各提交的完整树，同时覆盖根提交、合并结果和曾经改名的路径。
    const tree = git(repoRoot, ['ls-tree', '--full-tree', '-r', '-z', commit]);
    if (tree === undefined) {
      findings.push({ filePath: '.', line: 1, rule: 'GIT_HISTORY_TREE_UNAVAILABLE' });
      continue;
    }
    for (const entry of tree.split('\0').filter(Boolean)) {
      const separator = entry.indexOf('\t');
      const [mode, objectType, objectId] = entry.slice(0, separator).split(' ');
      const filePath = entry.slice(separator + 1);
      if (separator < 0 || !mode || !objectId || !filePath) {
        findings.push({ filePath: '.', line: 1, rule: 'GIT_HISTORY_TREE_UNREADABLE' });
        continue;
      }
      if (isForbiddenPath(filePath)) {
        findings.push({ filePath, line: 1, rule: 'FORBIDDEN_PATH' });
        continue;
      }
      if (mode === '160000' && objectType === 'commit') continue;
      if (objectType !== 'blob') {
        findings.push({ filePath, line: 1, rule: 'GIT_HISTORY_TREE_UNREADABLE' });
        continue;
      }

      // 内容按 blob 去重，路径仍单独检查，以捕捉内容不变的重命名。
      const paths = checkedPaths.get(objectId) ?? new Set<string>();
      if (paths.has(filePath)) continue;
      paths.add(filePath);
      checkedPaths.set(objectId, paths);
      let blobFindings = checkedBlobs.get(objectId);
      if (!blobFindings) {
        const content = git(repoRoot, ['cat-file', 'blob', objectId]);
        blobFindings = content === undefined
          ? [{ filePath: '', line: 1, rule: 'GIT_BLOB_UNREADABLE' }]
          : scanContentForSecrets('', content);
        checkedBlobs.set(objectId, blobFindings);
      }
      findings.push(...blobFindings.map((finding) => ({ ...finding, filePath })));
    }
  }
  return findings;
}

function checkRepo(allHistory: boolean): number {
  const repoRoot = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
  const index = git(repoRoot, ['ls-files', '--stage', '-z']);
  if (index === undefined) {
    console.error(formatFinding({ filePath: '.', line: 1, rule: 'GIT_INDEX_UNAVAILABLE' }));
    return 1;
  }

  const findings: Finding[] = [];
  const workingPaths = new Set<string>();
  // 从索引读取 blob，覆盖已暂存且随后从工作树改掉的内容。
  for (const entry of index.split('\0').filter(Boolean)) {
    const separator = entry.indexOf('\t');
    const [mode, objectId] = entry.slice(0, separator).split(' ');
    const filePath = entry.slice(separator + 1);
    if (separator < 0 || !mode || !objectId || !filePath) {
      findings.push({ filePath: '.', line: 1, rule: 'GIT_INDEX_UNREADABLE' });
      continue;
    }
    if (isForbiddenPath(filePath)) {
      findings.push({ filePath, line: 1, rule: 'FORBIDDEN_PATH' });
      continue;
    }
    if (mode === '160000') continue; // Git 子模块条目只记录提交引用。

    workingPaths.add(filePath);
    const content = git(repoRoot, ['cat-file', 'blob', objectId]);
    if (content === undefined) {
      findings.push({ filePath, line: 1, rule: 'GIT_BLOB_UNREADABLE' });
    } else {
      findings.push(...scanContentForSecrets(filePath, content));
    }
  }

  for (const filePath of workingPaths) {
    findings.push(...inspectWorktree(repoRoot, filePath));
  }
  if (allHistory) findings.push(...inspectHistory(repoRoot));
  for (const finding of new Set(findings.map(formatFinding))) {
    console.error(finding);
  }
  return findings.length > 0 ? 1 : 0;
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(resolve(entry)).href) {
  process.exitCode = checkRepo(process.argv.slice(2).includes('--all-history'));
}
