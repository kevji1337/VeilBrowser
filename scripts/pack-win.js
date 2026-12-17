const fs = require('node:fs');
const path = require('node:path');

const root = process.cwd();
const electronDist = path.join(root, 'node_modules', 'electron', 'dist');
const outDir = path.join(root, 'dist', 'VeilBrowser');
const appDir = path.join(outDir, 'resources', 'app');

console.log('[pack] Preparing dist/VeilBrowser...');
if (fs.existsSync(outDir)) {
  fs.rmSync(outDir, { recursive: true, force: true });
}
fs.mkdirSync(outDir, { recursive: true });

// 1. Copy Electron runtime (skip default_app.asar to avoid AV lock issues)
fs.cpSync(electronDist, outDir, {
  recursive: true,
  filter: (src) => !src.endsWith('default_app.asar'),
});

// 2. Rename electron.exe -> VeilBrowser.exe
const srcExe = path.join(outDir, 'electron.exe');
const dstExe = path.join(outDir, 'VeilBrowser.exe');
if (fs.existsSync(srcExe)) {
  fs.renameSync(srcExe, dstExe);
}

// 3. Copy built app (out/ + package.json)
fs.mkdirSync(appDir, { recursive: true });
fs.cpSync(path.join(root, 'out'), path.join(appDir, 'out'), { recursive: true });

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const prodPkg = {
  name: pkg.name,
  version: pkg.version,
  main: pkg.main,
  type: pkg.type,
  dependencies: pkg.dependencies,
};
fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify(prodPkg, null, 2));

// 4. Copy runtime node_modules (skip heavy dev-only folders)
const skipPkgs = new Set([
  'electron',
  'electron-builder',
  'electron-vite',
  'electron-winstaller',
  'app-builder-bin',
  'app-builder-lib',
  'vite',
  'typescript',
  'tailwindcss',
  '@tailwindcss',
  '@vitejs',
  '@types',
  'esbuild',
  'rollup',
  '7zip-bin',
]);

const srcModules = path.join(root, 'node_modules');
const dstModules = path.join(appDir, 'node_modules');
fs.mkdirSync(dstModules, { recursive: true });

for (const entry of fs.readdirSync(srcModules)) {
  if (entry.startsWith('.')) continue;
  if (skipPkgs.has(entry)) continue;
  fs.cpSync(path.join(srcModules, entry), path.join(dstModules, entry), { recursive: true });
}

console.log(`[pack] Done! Launch: ${dstExe}`);
