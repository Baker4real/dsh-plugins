import { realpath } from 'node:fs/promises';
import { isAbsolute, posix, resolve, win32 } from 'node:path';

function isWindowsAbsolute(path) {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\');
}

function isAnyAbsolute(path) {
  return isAbsolute(path) || isWindowsAbsolute(path);
}

function absolutePath(filePath, cwd) {
  if (isWindowsAbsolute(filePath)) return win32.normalize(filePath);
  if (isAbsolute(filePath)) return filePath;
  if (cwd && isWindowsAbsolute(cwd)) return win32.resolve(cwd, filePath);
  return resolve(cwd, filePath);
}

const DEFAULT_SKILLS_ROOT = 'D:\\agents\\skills-manager\\skills';
const DEFAULT_GUARDED_ENTRY = 'D:\\Codex\\.codex\\scripts\\install-skill-guarded.ps1';

function configuredPath(value, fallback) {
  if (typeof value !== 'string' || !value.trim()) return fallback;
  const path = value.trim();
  return isWindowsAbsolute(path) || (process.platform !== 'win32' && posix.isAbsolute(path)) ? path : fallback;
}

async function canonicalPath(filePath, cwd) {
  const absolute = absolutePath(filePath, cwd);
  const paths = isWindowsAbsolute(absolute) ? win32 : posix;
  // A patch may create several directories below an existing junction.
  let ancestor = absolute;
  for (;;) {
    try { return paths.join(await realpath(ancestor), paths.relative(ancestor, absolute)); }
    catch (error) {
      const parent = paths.dirname(ancestor);
      if (parent === ancestor || error.code !== 'ENOENT') return absolute;
      ancestor = parent;
    }
  }
}

async function mutationPaths(name, args) {
  if (name === 'write' || name === 'edit') return [args?.file_path];
  if (name !== 'apply_patch' || typeof args?.input !== 'string') return [];
  const { parsePatch, PatchParseError } = await import('@deepseek-ai/dsh-fs-patch');
  try {
    return parsePatch(args.input).flatMap(op => op.moveTo === undefined ? [op.path] : [op.path, op.moveTo]);
  } catch (error) {
    if (error instanceof PatchParseError) return []; // The file tool owns syntax diagnostics and never applies these.
    throw error;
  }
}

function isInsideSkillsRoot(path, root) {
  const paths = isWindowsAbsolute(root) ? win32 : posix;
  const relative = paths.relative(root, path);
  return relative !== '..' && !relative.startsWith(`..${paths.sep}`) && !paths.isAbsolute(relative);
}

function isInsideAsar(path) {
  return /\/app\.asar(?:\/|$)/i.test(path.replace(/\\/g, '/'));
}

function asarGuidance(ctx) {
  const providers = ctx.get('cordisInspect')?.list() ?? [];
  const host = id => providers.some(row => row.platform === 'host' && row.id === id);
  return 'app.asar 是打包文件，原生 grep/glob 不能检索其中的路径。已知文件请用 read 分段读取。' +
    (host('SourceNav') ? '可用 Host SourceNav 定位和检索包内文件。' :
      '需要列目录或有界检索时，按 dsh-doc 使用 DSH_NODE_EXECUTABLE（ELECTRON_RUN_AS_NODE=1）。') +
    (host('Source') ? '可用 Host Source.searchFile 检索单个已知文件。' : '');
}

export const inject = ['workingDirectory'];

export function apply(ctx, config = {}) {
  const skillsRoot = configuredPath(config.skillsRoot, DEFAULT_SKILLS_ROOT);
  const guardedEntry = configuredPath(config.guardedEntry, DEFAULT_GUARDED_ENTRY);
  const physicalRoot = canonicalPath(skillsRoot);
  ctx.on('tools/pre-execute', async (exec, next) => {
    const decision = await next();
    if (decision.kind !== 'allow') return decision;

    const toolName = exec.name;
    const args = exec.arguments;

    if (toolName === 'grep' || toolName === 'glob') {
      const searchPath = args?.path ?? '.';
      const cwd = exec.agent ? ctx.workingDirectory.get(exec.agent.session) : undefined;
      if (!isAnyAbsolute(searchPath) && !cwd) return decision;
      if (!isInsideAsar(await canonicalPath(searchPath, cwd))) return decision;
      return { kind: 'deny', reason: asarGuidance(ctx) };
    }

    const paths = await mutationPaths(toolName, args);
    if (!paths.length) return decision;
    const cwd = exec.agent ? ctx.workingDirectory.get(exec.agent.session) : undefined;
    const fs = ctx.get('fs');
    for (const filePath of paths) {
      if (exec.signal?.aborted) return { kind: 'cancel' };
      if (typeof filePath !== 'string' || !filePath) continue;
      // Use the file tool's provider for standalone calls, home expansion and aliases.
      const target = await fs?.resolve(filePath, { cwd, signal: exec.signal });
      const displayPath = target?.displayPath ?? absolutePath(filePath, cwd ?? process.cwd());
      const physicalPath = target ? fs.processPath(target) : await canonicalPath(displayPath);
      if (!isInsideSkillsRoot(displayPath, skillsRoot) && !isInsideSkillsRoot(physicalPath, await physicalRoot)) continue;
      return {
        kind: 'deny',
        reason: `直接写入现役 skills 根（${skillsRoot}）被拦截。` +
          `skill 的安装、更新和重写只能走受管入口 ${guardedEntry}（先 --dry-run 再 apply）。` +
          '请先在候选目录里改好，再用受管入口安装。',
      };
    }
    return decision;
  });
}
