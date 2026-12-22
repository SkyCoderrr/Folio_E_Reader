// npm run set-version 1.2.0: writes the version everywhere it is kept. src/app/version.test.ts
// checks that the places agree and that CHANGELOG.md has an entry for it.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const next = process.argv[2] ?? '';
if (!/^\d+\.\d+\.\d+(-[0-9a-z.]+)?$/i.test(next)) {
  console.error('Usage: npm run set-version <major.minor.patch>');
  process.exit(1);
}
const JSON_VERSION = /^( {2}"version": ")[^"]+/m;
const places = [
  ['package.json', JSON_VERSION],
  ['package-lock.json', JSON_VERSION],
  ['package-lock.json', /("packages": \{\s+"": \{\s+"name": "e-reader",\s+"version": ")[^"]+/],
  ['src-tauri/tauri.conf.json', JSON_VERSION],
  ['src-tauri/Cargo.toml', /^(name = "e-reader"\r?\nversion = ")[^"]+/m],
  ['src-tauri/Cargo.lock', /^(name = "e-reader"\r?\nversion = ")[^"]+/m],
];
for (const [name, pattern] of places) {
  const file = fileURLToPath(new URL(`../${name}`, import.meta.url));
  const text = readFileSync(file, 'utf8');
  if (!pattern.test(text)) throw new Error(`No version found in ${name}`);
  writeFileSync(file, text.replace(pattern, (_, before) => before + next));
}
console.log(`Version ${next}. Describe it in CHANGELOG.md.`);
