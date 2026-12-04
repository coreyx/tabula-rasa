#!/usr/bin/env node
// Verifies the Vite build produced a loadable extension in dist/. Exits non-zero with a clear message otherwise.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');

const required = [
  'manifest.json',
  'background.js',
  'dashboard.html',
  'sidepanel.html',
  'popup.html',
  'welcome.html',
  'theme-init.js',
  'icons/icon16.png',
  'icons/icon32.png',
  'icons/icon48.png',
  'icons/icon128.png',
  '_locales/en/messages.json',
];

const problems = [];
if (!existsSync(dist)) problems.push('dist/ does not exist (did "vite build" run?)');
else {
  for (const rel of required) {
    const file = join(dist, rel);
    if (!existsSync(file)) problems.push(`missing dist/${rel}`);
    else if (statSync(file).size === 0) problems.push(`empty dist/${rel}`);
  }
  // Each page must load the early appearance script, or it paints the light theme before settings load.
  for (const page of ['dashboard.html', 'sidepanel.html', 'popup.html', 'welcome.html']) {
    const file = join(dist, page);
    if (existsSync(file) && !/<script src="theme-init\.js"><\/script>/.test(readFileSync(file, 'utf8'))) {
      problems.push(`dist/${page} does not load theme-init.js`);
    }
  }
  const manifestPath = join(dist, 'manifest.json');
  if (existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
      if (manifest.manifest_version !== 3) problems.push('manifest.json is not manifest_version 3');
      if (manifest.version !== pkg.version) problems.push(`manifest version ${manifest.version} differs from package.json ${pkg.version}`);
      const sw = manifest.background?.service_worker;
      if (sw && !existsSync(join(dist, sw))) problems.push(`manifest service worker "${sw}" not found in dist/`);
      const panel = manifest.side_panel?.default_path;
      if (panel && !existsSync(join(dist, panel))) problems.push(`manifest side panel "${panel}" not found in dist/`);
      for (const icon of Object.values(manifest.icons ?? {})) {
        if (!existsSync(join(dist, icon))) problems.push(`manifest icon "${icon}" not found in dist/`);
      }
    } catch (e) {
      problems.push(`dist/manifest.json is not valid JSON: ${e.message}`);
    }
  }
}

if (problems.length) {
  console.error('postbuild: the extension build is incomplete:\n' + problems.map((p) => `  - ${p}`).join('\n'));
  process.exit(1);
}
console.log(`postbuild: dist/ looks complete (${required.length} files checked).`);
