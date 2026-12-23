/**
 * Opt-in smoke test against an installed DSH 0.3.0-rc.5.
 *
 *   $env:DSH_CLI = 'D:\...\dsh.cmd'
 *   pnpm test:integration
 *
 * It creates a disposable DSH_HOME, never touches the active profile, and
 * exercises two independent native Sessions with a deterministic mock model.
 */
import {mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const cli = process.env.DSH_CLI;
if (!cli) {
  console.log('SKIP: set DSH_CLI to the DSH launcher (dsh.cmd on Windows) to run this smoke test.');
  process.exit(0);
}

const home = mkdtempSync(join(tmpdir(), 'vox-dsh-memory-smoke-'));
const env = {...process.env, DSH_HOME: home};
let passed = false;

function run(args, extra = {}) {
  const options = {
    cwd: root,
    env: {...env, ...extra.env},
    encoding: 'utf8',
    timeout: 120_000,
  };
  let result;
  if (process.platform === 'win32') {
    const quote = (arg) => /[\s"&|<>^()]/u.test(arg) ? `"${arg.replaceAll('"', '""')}"` : arg;
    const command = [cli, ...args].map(quote).join(' ');
    result = spawnSync(command, [], {...options, shell: true});
  } else {
    result = spawnSync(cli, args, options);
  }
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`dsh exited ${result.status}\n${result.stdout}\n${result.stderr}`);
  }
  return result;
}

function patchProfile() {
  const profile = join(home, 'profiles', 'voxmemtest');
  const packagePath = join(profile, 'package.json');
  const manifest = JSON.parse(readFileSync(packagePath, 'utf8'));
  for (const bundle of ['@vox/dsh-memory', '@vox/dsh-mock-llm']) {
    if (!manifest.dsh.profile.bundles.includes(bundle)) manifest.dsh.profile.bundles.push(bundle);
  }
  writeFileSync(packagePath, JSON.stringify(manifest, null, 2));
  writeFileSync(join(profile, 'cordis.patch.yml'), [
    '- id: agent-default-model',
    '  config:',
    '    provider: vox-test',
    '    model: mock',
    '- id: vox-memory',
    '  config:',
    '    presetBindings:',
    '      - null',
    '',
  ].join('\n'));
}

function finalText(stdout) {
  for (const line of stdout.split(/\r?\n/).reverse()) {
    if (!line.startsWith('{')) continue;
    const event = JSON.parse(line);
    if (event.type === 'final') return event.text;
  }
  return undefined;
}

try {
  run(['--profile', 'voxmemtest', '--from-default-profile', 'headless', '--dump-config']);
  run(['plugin', '--profile', 'voxmemtest', 'add', join(root, 'packages', 'dsh-memory')]);
  run(['plugin', '--profile', 'voxmemtest', 'add', join(root, 'tests', 'support', 'dsh-mock-llm')]);
  patchProfile();

  const first = run(['--profile', 'voxmemtest', '--approval-policy', 'never', '--json', '记住：我不吃香菜']);
  if (finalText(first.stdout) !== 'DIRECTIVE_ACCEPTED') {
    throw new Error(`the first native turn did not complete as expected:\n${first.stdout}`);
  }
  const recordDirectory = join(home, 'storages', 'vox_memory', 'records');
  if (!existsSync(recordDirectory)) throw new Error('the memory domain did not persist a record directory');

  const second = run(['--profile', 'voxmemtest', '--approval-policy', 'never', '--json', '晚上吃什么好？']);
  if (finalText(second.stdout) !== 'FACT_VISIBLE') {
    throw new Error(`a fresh native Session did not receive the committed memory:\n${second.stdout}`);
  }
  passed = true;
  console.log('PASS: explicit memory committed after turn/end and was visible to a new native Session.');
} finally {
  if (!passed && process.env.VOX_KEEP_TEST_HOME === '1') {
    console.error(`Kept failed DSH_HOME for inspection: ${home}`);
  } else {
    rmSync(home, {recursive: true, force: true});
  }
}
