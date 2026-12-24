import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

for (const platform of ['windows','macos']) test(`${platform} journal is a navigable RC.5 sidebar panel`, () => {
  const dir = mkdtempSync(join(tmpdir(),'vox-nav-test-'));
  try {
    const output = join(dir,'client.js');
    const env = {...process.env,XIAOZI_ARCH_CLIENT_OUT:output};
    delete env.XIAOZI_ARCH_RENDER_ASSETS;
    const run = spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/build-legacy-ui.mjs',import.meta.url)),`--platform=${platform}`],{encoding:'utf8',env});
    assert.equal(run.status,0,run.stderr);
    const source = readFileSync(output,'utf8');
    assert.match(source,/name:'main',key:panelId\},JournalPanel/);
    assert.match(source,/name:'sidebar\.panellist',id:panelId,order:46/);
    assert.match(source,/const panelId='purple-voice-journal'/);
    assert.match(source,/ctx\.layout\.selectPanel\('purple-voice-journal'\)/);
    const syntax=spawnSync(process.execPath,['--check',output],{encoding:'utf8'});
    assert.equal(syntax.status,0,syntax.stderr);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
