import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';

const runFile = promisify(execFile);
const PREFLIGHT_FILE = 'D:/Codex/.codex/scripts/Invoke-CheckedPowerShell.ps1';
const PREFLIGHT_TTL_MS = 10_000;
const PREFLIGHT_CACHE_LIMIT = 32;
const CHECKED_POWERSHELL = /(?<![\w-])Invoke-CheckedPowerShell(?:\.ps1)?(?![\w.-])/iu;
const COMMAND_TEXT = /(?<![\w-])-CommandText(?:\s*:\s*|\s+)"/giu;
const VARIABLE_START = /[\p{L}_({?$^]/u;

export class UnsafeCheckedPowerShellError extends Error {
  code = "UNSAFE_CHECKED_POWERSHELL_COMMANDTEXT";

  constructor() {
    super("Refusing Invoke-CheckedPowerShell -CommandText with a double-quoted string containing an unescaped $ variable or subexpression. Use -ScriptPath instead, or use single-quoted -CommandText.");
    this.name = "UnsafeCheckedPowerShellError";
  }
}

function hasInterpolation(command, openingQuote) {
  for (let index = openingQuote + 1; index < command.length; index += 1) {
    const character = command[index];
    if (character === "`") {
      index += 1;
      continue;
    }
    if (character === '"') {
      if (command[index + 1] === '"') {
        index += 1;
        continue;
      }
      return false;
    }
    if (character === "$" && index + 1 < command.length && VARIABLE_START.test(command[index + 1])) return true;
  }
  return false;
}

export function hasUnsafeCheckedPowerShellCommand(command) {
  if (typeof command !== "string" || !CHECKED_POWERSHELL.test(command)) return false;
  COMMAND_TEXT.lastIndex = 0;
  let match;
  while ((match = COMMAND_TEXT.exec(command)) !== null) {
    if (hasInterpolation(command, match.index + match[0].length - 1)) return true;
  }
  return false;
}

// Fixes only for reasons whose remedy is fixed by the checker's own rule; other reasons pass through unchanged.
const PREFLIGHT_FIXES = {
  'bare-comma-array': "修法：给 --json 的字段列表加单引号，例如 --json 'number,title,state'；不加引号时 PowerShell 会把逗号列表拆成多个参数。",
  'comments-json-mutually-exclusive': "修法：gh issue view 不能同时用 --comments 和 --json；去掉 --comments，改在字段列表里取 comments，例如 --json 'body,comments'。",
  'single-quoted-backslash-quote': "修法：PowerShell 单引号串不转义 \\\"；改用 @' ... '@ | python - 或写入 .py 文件后执行。",
  'multiline-inline-python': "修法：多行 Python 不要塞进 python -c 引号串；改用 PowerShell here-string（@' ... '@ | python -）或写入 .py 文件。",
  'unguarded-pipe-write': "修法：gh api 失败时管道右侧的 python 仍会写出空文件；改用 gh api -H 'Accept: application/vnd.github.raw' ... > file 或先检查 $LASTEXITCODE 再落盘。",
};

export function formatPreflightRejection(diagnostic) {
  const reason = /\breason=([\w-]+)/u.exec(diagnostic)?.[1];
  const fix = reason && Object.hasOwn(PREFLIGHT_FIXES, reason) ? PREFLIGHT_FIXES[reason] : undefined;
  return `PowerShell 参数预检拒绝了命令：${diagnostic}${fix ? `\n${fix}` : ''}`;
}

function needsNativePreflight(command) {
  if (typeof command !== 'string') return false;
  if (/\bgh(?:\.exe)?\b/iu.test(command) && /--json\b/iu.test(command)) return true;
  if (/\b(?:python3?|py)(?:\.exe)?\b/iu.test(command) && /(?:^|\s)-c(?:\s|$)/u.test(command)) return true;
  if (/\bgh(?:\.exe)?\s+api\b/iu.test(command) && /\|/u.test(command)) return true;
  return false;
}

async function checkerDigest(signal) {
  // A read failure disables reuse; the actual CheckOnly call still owns the diagnostic.
  const script = await fs.readFile(PREFLIGHT_FILE, { signal }).catch(() => undefined);
  signal?.throwIfAborted();
  return script && createHash('sha256').update(script).digest('hex');
}

async function checkNativeArguments(command, signal, cache) {
  // The existing parser owns native-argument syntax. CheckOnly parses text and never runs it.
  signal?.throwIfAborted();
  try {
    const digest = await checkerDigest(signal);
    if (cache.checker !== digest) {
      cache.successes.clear();
      cache.checker = digest;
    }
    const key = createHash('sha256').update(command, 'utf16le').digest('hex');
    if (digest && cache.successes.get(key) > performance.now()) return;

    await runFile('pwsh', ['-NoProfile', '-NonInteractive', '-File', PREFLIGHT_FILE, '-CommandText', command, '-CheckOnly'], {
      encoding: 'utf8', windowsHide: true, timeout: 10000, maxBuffer: 16384, signal,
    });
    // Do not publish a success across a checker update or share an in-flight cancellation.
    if (digest && await checkerDigest(signal) === digest && cache.checker === digest) {
      cache.successes.delete(key);
      if (cache.successes.size >= PREFLIGHT_CACHE_LIMIT) cache.successes.delete(cache.successes.keys().next().value);
      cache.successes.set(key, performance.now() + PREFLIGHT_TTL_MS);
    }
  } catch (error) {
    if (signal?.aborted) throw new DOMException('PowerShell 参数预检已取消。', 'AbortError');
    // execFile's message contains its argv, which can include private command arguments. Never expose it.
    const diagnostic = String(error.stderr ?? '').split(/\r?\n/).find(line => /^CheckedPowerShell (?:native-argument-error|syntax-error|parameter-error|input-error|regex-error)\b/.test(line));
    const failure = new Error(diagnostic
      ? formatPreflightRejection(diagnostic)
      : 'PowerShell 参数预检不可用，命令尚未执行；请检查受检入口与 PowerShell Core 7。');
    failure.name = 'PowerShellPreflightError';
    failure.code = diagnostic ? 'PWSH_PREFLIGHT_REJECTED' : 'PWSH_PREFLIGHT_UNAVAILABLE';
    throw failure;
  }
}

export function createPwshPreflight() {
  const cache = { checker: undefined, successes: new Map() };
  return async (command, signal) => {
    if (hasUnsafeCheckedPowerShellCommand(command)) throw new UnsafeCheckedPowerShellError();
    if (process.platform === 'win32' && needsNativePreflight(command)) {
      await checkNativeArguments(command, signal, cache);
      signal?.throwIfAborted();
    }
  };
}

export function createPwshGuardTool(original) {
  const preflight = createPwshPreflight();
  return {
    ...original,
    description: `${original.description} Commands invoking Invoke-CheckedPowerShell(.ps1) with a double-quoted -CommandText containing an unescaped $ variable or subexpression are rejected before execution; use -ScriptPath instead. Direct gh calls with a separate --json argument are checked for native field-list and comment-option mistakes before execution.`,
    async execute(args, exec) {
      await preflight(args?.command, exec.signal);
      return original.execute(args, exec);
    },
  };
}
