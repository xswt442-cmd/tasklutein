// Syncs .github/engineering/ and installed skills from the canonical engineering source
// into a downstream product repository without overwriting local modifications.

import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const engineeringRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const samePath = (left, right) => (process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right);

function walk(dir, base = dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full, base));
    else files.push(relative(base, full).split('\\').join('/'));
  }
  return files;
}

function git(repo, args) {
  const result = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr?.trim() || 'unknown error'}`);
  }
  return result.stdout.trim();
}

function assertNotSymlink(repo, relPath) {
  let current = repo;
  for (const part of relPath.split('/')) {
    current = join(current, part);
    try {
      if (lstatSync(current).isSymbolicLink()) throw new Error(`Refusing symlink target: ${relPath}`);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

function assertDownstreamRoot(repo) {
  if (!existsSync(join(repo, '.git'))) throw new Error('Target is not a Git working tree');
  const top = realpathSync.native(git(repo, ['rev-parse', '--show-toplevel']));
  const realTarget = realpathSync.native(repo);
  if (!samePath(top, realTarget)) throw new Error('Target must be the repository root');
  const realSourceRepo = realpathSync.native(resolve(engineeringRoot, '..', '..'));
  if (samePath(realTarget, realSourceRepo) || existsSync(join(realTarget, '.github', 'engineering', '.canonical-source'))) {
    throw new Error('Refusing to sync into the canonical engineering source repository');
  }
}

function installedSkills() {
  const skills = join(engineeringRoot, 'skills');
  return readdirSync(skills, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(join(skills, entry.name, 'scripts', 'install.mjs')))
    .flatMap(({ name }) => {
      const directory = join(skills, name);
      return walk(directory).filter(file => file !== 'scripts/install.mjs').map(file => ({
        from: join(directory, file),
        targetRel: file.startsWith('repo/') ? file.slice(5) : `.agents/skills/${name}/${file}`,
      }));
    });
}

function contents(path) {
  try { return readFileSync(path); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function assertUnchanged(repo, item) {
  assertNotSymlink(repo, item.targetRel);
  const status = git(repo, ['status', '--porcelain', '--ignored', '--untracked-files=all', '--', item.targetRel]);
  const current = contents(item.targetPath);
  if (status || (item.previous === null ? current !== null : !current?.equals(item.previous))) {
    throw new Error(`Refusing to overwrite locally modified or untracked file: ${item.targetRel} (${status || 'changed during sync'})`);
  }
}

function writeUpdate(repo, item) {
  const parent = dirname(item.targetPath);
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(join(parent, '.engineering-sync-'));
  const staged = join(staging, 'content');
  try {
    writeFileSync(staged, item.source, item.previous === null ? undefined : { mode: lstatSync(item.targetPath).mode & 0o777 });
    assertUnchanged(repo, item);
    if (item.previous === null) linkSync(staged, item.targetPath);
    else renameSync(staged, item.targetPath);
  } finally {
    rmSync(staged, { force: true });
    rmSync(staging, { recursive: true, force: true });
  }
}

function sync(repo, apply) {
  assertDownstreamRoot(repo);
  const sourceFiles = walk(engineeringRoot).filter((file) => file !== '.canonical-source').sort();
  const targetEngineering = join(repo, '.github', 'engineering');
  const targetFiles = existsSync(targetEngineering)
    ? new Set(walk(targetEngineering).filter((file) => file !== '.canonical-source'))
    : new Set();

  const missing = [];
  const changed = [];
  const extra = [...targetFiles].filter((file) => !sourceFiles.includes(file)).sort();

  const targets = sourceFiles.map(rel => ({ from: join(engineeringRoot, rel), targetRel: `.github/engineering/${rel}` }));
  targets.push(...installedSkills());
  for (const { from, targetRel } of targets) {
    const targetPath = join(repo, targetRel);
    assertNotSymlink(repo, targetRel);
    const source = readFileSync(from);
    const previous = contents(targetPath);
    const item = { targetRel, targetPath, source, previous };
    if (previous === null) missing.push(item);
    else if (!previous.equals(source)) changed.push(item);
  }

  const pending = [...missing, ...changed];
  if (apply) {
    for (const item of pending) assertUnchanged(repo, item);
    for (const item of pending) writeUpdate(repo, item);
  }

  for (const item of missing) console.log(`${apply ? 'Created' : 'Missing'}: ${item.targetRel}`);
  for (const item of changed) console.log(`${apply ? 'Updated' : 'Out of sync'}: ${item.targetRel}`);
  for (const rel of extra) console.log(`Extra in target (kept): .github/engineering/${rel}`);

  if (!apply && pending.length > 0) {
    console.error('Run with --apply after reviewing the target repository.');
    process.exitCode = 1;
    return;
  }
  if (pending.length === 0) {
    console.log('Engineering files and skills are in sync.');
  }
}

const [mode, target] = process.argv.slice(2);
if (!['--check', '--apply'].includes(mode) || !target) {
  console.error('Usage: node .github/engineering/scripts/sync-engineering.mjs --check|--apply /path/to/repository');
  process.exitCode = 2;
} else {
  try {
    sync(resolve(target), mode === '--apply');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
