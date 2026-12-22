import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');
const crate = /^name = "e-reader"\r?\nversion = "([^"]+)"/m;

it('has one version everywhere, described in the changelog (npm run set-version)', () => {
  const { version } = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  expect({
    lock: lock.version,
    lockRoot: lock.packages[''].version,
    tauri: JSON.parse(read('src-tauri/tauri.conf.json')).version,
    cargo: crate.exec(read('src-tauri/Cargo.toml'))?.[1],
    cargoLock: crate.exec(read('src-tauri/Cargo.lock'))?.[1],
    changelog: /^## (\S+)/m.exec(read('CHANGELOG.md'))?.[1],
  }).toEqual({
    lock: version,
    lockRoot: version,
    tauri: version,
    cargo: version,
    cargoLock: version,
    changelog: version,
  });
});
