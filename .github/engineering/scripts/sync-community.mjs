// Checks the two community health files a public repository is expected to keep.
// GitHub resolves these fixed names from .github/, the repository root, or docs/,
// in that order. Downstream repositories adapt the content to their own facts, so
// the check covers placement and required sections rather than byte equality with
// the canonical templates. Existing copies are never overwritten.

import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const locations = ['.github', '', 'docs'];
const samePath = (left, right) => (process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right);
const files = [
  {
    name: 'SECURITY.md',
    template: 'templates/SECURITY.md',
    headings: [['## Supported versions', '## 受支持的版本'], ['## Reporting', '## 报告方式', '## 上报渠道']],
  },
  {
    name: 'CONTRIBUTING.md',
    template: 'templates/CONTRIBUTING.md',
    headings: [['## Verification', '## 验证']],
    reference: 'SECURITY.md',
  },
];

function copies(repo, name) {
  const present = locations
    .map((dir) => ({ dir: dir || 'repository root', path: dir ? join(repo, dir, name) : join(repo, name) }))
    .filter((entry) => existsSync(entry.path));
  const nested = new Set();
  const visit = (dir) => {
    for (const entry of readdirSync(join(repo, dir), { withFileTypes: true })) {
      if (entry.isDirectory()) visit(join(dir, entry.name));
      else if (dir !== 'docs') {
        const filename = entry.name.toLowerCase();
        const stem = name.toLowerCase().slice(0, -3);
        if (filename === `${stem}.md` || (filename.startsWith(`${stem}.`) && filename.endsWith('.md'))) {
          nested.add(join(dir, entry.name).split('\\').join('/'));
        }
      }
    }
  };
  if (existsSync(join(repo, 'docs'))) visit('docs');
  return { present, nested: [...nested].sort() };
}

function inspect(repo, spec) {
  const { present, nested } = copies(repo, spec.name);
  if (nested.length > 0) {
    const places = [...present.map((entry) => entry.dir), ...nested];
    return { spec, state: places.length > 1 ? 'duplicate' : 'misplaced', places };
  }
  if (present.length === 0) return { spec, state: 'missing' };
  if (present.length > 1) {
    return { spec, state: 'duplicate', places: present.map((entry) => entry.dir) };
  }
  const text = readFileSync(present[0].path, 'utf8');
  const absent = spec.headings
    .filter((candidates) => !candidates.some((heading) => text.includes(heading)))
    .map((candidates) => candidates[0]);
  if (spec.reference && !text.includes(spec.reference)) absent.push(spec.reference);
  if (absent.length) return { spec, state: 'incomplete', place: present[0].dir, absent };
  return { spec, state: 'ok', place: present[0].dir };
}

function sync(repo, apply) {
  const top = spawnSync('git', ['-C', repo, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true });
  if (top.error) throw top.error;
  if (top.status !== 0 || !samePath(realpathSync.native(top.stdout.trim()), realpathSync.native(repo))) {
    throw new Error('Target is not the root of a Git working tree');
  }
  const results = files.map((spec) => inspect(repo, spec));
  for (const result of results) {
    if (result.state === 'ok') console.log(`OK: ${result.spec.name} (${result.place})`);
    else if (result.state === 'missing') console.log(`Missing: ${result.spec.name}`);
    else if (result.state === 'duplicate') console.log(`Duplicate: ${result.spec.name} in ${result.places.join(', ')}`);
    else if (result.state === 'misplaced') console.log(`Misplaced: ${result.spec.name} in ${result.places.join(', ')}`);
    else console.log(`Incomplete: ${result.spec.name} (${result.place}) lacks ${result.absent.join(', ')}`);
  }
  const problems = results.filter((result) => result.state !== 'ok');
  if (!problems.length) {
    console.log('Community health files are present and complete.');
    return;
  }
  if (!apply) {
    console.error('Run with --apply to create missing files from the canonical templates. Existing files are never overwritten.');
    process.exitCode = 1;
    return;
  }
  let unresolved = 0;
  for (const result of problems) {
    if (result.state !== 'missing') {
      unresolved += 1;
      continue;
    }
    const target = join(repo, '.github', result.spec.name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(join(sourceRoot, result.spec.template)));
    console.log(`Created: .github/${result.spec.name}`);
  }
  if (unresolved) {
    console.error(`${unresolved} file(s) need a manual review; this tool never overwrites an existing copy.`);
    process.exitCode = 2;
  }
}

if (process.argv.length !== 4 || !['--check', '--apply'].includes(process.argv[2])) {
  console.error('Usage: node .github/engineering/scripts/sync-community.mjs --check|--apply /path/to/repository');
  process.exitCode = 2;
} else {
  try {
    sync(resolve(process.argv[3]), process.argv[2] === '--apply');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
