import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { id } from '../../extension-key.json';

const SCRIPT = join(import.meta.dirname, '../../scripts/setup-ollama-macos.sh');

describe.skipIf(process.platform !== 'darwin')('setup-ollama-macos.sh (own HOME, stand-in launchctl)', () => {
  let home: string;
  let plist: string;
  const calls = () => (existsSync(join(home, 'calls')) ? readFileSync(join(home, 'calls'), 'utf8') : '');
  const run = (...args: string[]) => spawnSync('/bin/bash', [SCRIPT, ...args], { encoding: 'utf8', env: { HOME: home, PATH: `${home}:/usr/bin:/bin` } });
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'webhand-setup-'));
    plist = join(home, 'Library/LaunchAgents/com.webhand.ollama-origins.plist');
    writeFileSync(join(home, 'launchctl'), '#!/bin/bash\n[ "$1" = getenv ] && { cat "$HOME/env" 2>/dev/null; exit 0; }\necho "$@" >> "$HOME/calls"\n');
    chmodSync(join(home, 'launchctl'), 0o755);
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const agent = () => JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plist], { encoding: 'utf8' }));
  const setenv = `/bin/launchctl setenv OLLAMA_ORIGINS "chrome-extension://${id}"`;

  it('installs a valid agent for the fixed ID that sets the origin and does not open Ollama', () => {
    const r = run();
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const p = agent();
    expect(p).toMatchObject({ Label: 'com.webhand.ollama-origins', RunAtLoad: true });
    expect(p.ProgramArguments).toEqual(['/bin/sh', '-c', setenv]);
    expect(calls()).toMatch(/bootstrap gui\/\d+ .*com\.webhand\.ollama-origins\.plist/);
    expect(r.stdout).toContain('REMOVE OLLAMA FROM LOGIN ITEMS');
    expect(r.stdout).toContain('It does not open Ollama.');
  });
  it('--open-at-login opens Ollama after the origin is set; a plain run takes that back', () => {
    const r = run('--open-at-login');
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(agent().ProgramArguments).toEqual(['/bin/sh', '-c', `${setenv}; /usr/bin/open -a Ollama`]);
    expect(r.stdout).toContain('then opens Ollama.');
    expect(run().status).toBe(0);
    expect(agent().ProgramArguments).toEqual(['/bin/sh', '-c', setenv]);
  });
  it('--uninstall removes it, and unsets only its own value', () => {
    run();
    writeFileSync(join(home, 'env'), `chrome-extension://${id}\n`);
    expect(run('--uninstall').status).toBe(0);
    expect(existsSync(plist)).toBe(false);
    expect(calls()).toMatch(/unsetenv OLLAMA_ORIGINS\nbootout/);
    expect(run('--uninstall').stdout).toContain('Nothing to remove');

    rmSync(join(home, 'calls'));
    run();
    writeFileSync(join(home, 'env'), 'https://mine.example\n');
    run('--uninstall');
    expect(calls()).not.toContain('unsetenv');
  });
  it('refuses a bad ID and unknown options', () => {
    expect(run('--id', '"; rm -rf ~').status).toBe(2);
    expect(run('--id').stderr).toContain('Not a Chrome extension ID');
    expect(run('--nope').status).toBe(2);
    expect(existsSync(plist)).toBe(false);
  });
});
