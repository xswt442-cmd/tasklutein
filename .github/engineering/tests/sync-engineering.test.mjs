import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/sync-engineering.mjs', import.meta.url));
const sourceRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)));

function run(args, cwd = sourceRoot) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', windowsHide: true });
  if (result.error) throw result.error;
  return result;
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'engineering-cmd-sync-test-'));
  assert.equal(spawnSync('git', ['init', '--quiet', root], { cwd: root, encoding: 'utf8' }).status, 0);
  return root;
}

test('check is read-only and apply syncs engineering files and skills without .canonical-source', () => {
  const root = fixture();
  try {
    const checkBefore = run(['--check', root]);
    assert.equal(checkBefore.status, 1);
    assert.match(checkBefore.stdout, /Missing: \.github\/engineering\/ENGINEERING_STANDARD\.md/);
    assert.equal(existsSync(join(root, '.github/engineering/ENGINEERING_STANDARD.md')), false);

    const applied = run(['--apply', root]);
    assert.equal(applied.status, 0, applied.stderr);
    assert.equal(existsSync(join(root, '.github/engineering/.canonical-source')), false);
    assert.equal(existsSync(join(root, '.github/engineering/ENGINEERING_STANDARD.md')), true);
    assert.equal(existsSync(join(root, '.agents/skills/mydocs/SKILL.md')), true);
    assert.equal(existsSync(join(root, '.github/PULL_REQUEST_TEMPLATE.md')), true);

    const checkAfter = run(['--check', root]);
    assert.equal(checkAfter.status, 0, checkAfter.stdout + checkAfter.stderr);
    assert.match(checkAfter.stdout, /Engineering files and skills are in sync\./);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('apply refuses to overwrite locally modified downstream engineering files', () => {
  const root = fixture();
  try {
    assert.equal(run(['--apply', root]).status, 0);
    assert.equal(spawnSync('git', ['add', '.'], { cwd: root }).status, 0);
    assert.equal(spawnSync('git', ['-c', 'user.name=Sync Test', '-c', 'user.email=sync@example.test', '-c',
      'commit.gpgsign=false', 'commit', '--no-verify', '-m', 'test: track synced files'], { cwd: root }).status, 0);
    const target = join(root, '.github/engineering/README.md');
    writeFileSync(target, '# local edit\n');
    const refused = run(['--apply', root]);
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /Refusing to overwrite locally modified/);
    assert.equal(readFileSync(target, 'utf8'), '# local edit\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('apply rejects an ignored skill edit before copying missing engineering files', () => {
  const root = fixture();
  try {
    const relative = '.agents/skills/mydocs/SKILL.md';
    writeFileSync(join(root, '.gitignore'), relative + '\n');
    mkdirSync(join(root, '.agents/skills/mydocs'), { recursive: true });
    writeFileSync(join(root, relative), 'local skill\n');
    const result = run(['--apply', root]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Refusing to overwrite.*SKILL\.md/);
    assert.equal(readFileSync(join(root, relative), 'utf8'), 'local skill\n');
    assert.equal(existsSync(join(root, '.github/engineering/README.md')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('sync-engineering refuses to target the canonical source repository itself', () => {
  const refused = run(['--check', sourceRoot]);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /Refusing to sync into the canonical engineering source/);
});

test('extra files in target .github/engineering are kept and reported', () => {
  const root = fixture();
  try {
    assert.equal(run(['--apply', root]).status, 0);
    mkdirSync(join(root, '.github/engineering/local'), { recursive: true });
    writeFileSync(join(root, '.github/engineering/local/note.md'), 'keep me\n');
    const check = run(['--check', root]);
    assert.equal(check.status, 0, check.stdout + check.stderr);
    assert.match(check.stdout, /Extra in target \(kept\): \.github\/engineering\/local\/note\.md/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
