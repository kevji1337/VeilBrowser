const fs = require('node:fs');
const path = require('node:path');

const root = process.cwd();
const electronDist = path.join(root, 'node_modules', 'electron', 'dist');
const outDir = path.join(root, 'dist', 'VeilBrowser');
const appDir = path.join(outDir, 'resources', 'app');

console.log('[pack] Preparing dist/VeilBrowser...');

let fullRebuild = true;
if (fs.existsSync(outDir)) {
  try {
    fs.rmSync(outDir, { recursive: true, force: true });
  } catch (err) {
    if (err && (err.code === 'EPERM' || err.code === 'EBUSY')) {
      console.log('[pack] VeilBrowser.exe is running — hot-updating out/ and public/ in place...');
      fullRebuild = false;
    } else {
      throw err;
    }
  }
}

if (fullRebuild) {
  fs.mkdirSync(outDir, { recursive: true });
  fs.cpSync(electronDist, outDir, {
    recursive: true,
    filter: (src) => !src.endsWith('default_app.asar'),
  });
  const srcExe = path.join(outDir, 'electron.exe');
  const dstExe = path.join(outDir, 'VeilBrowser.exe');
  if (fs.existsSync(srcExe)) {
    fs.renameSync(srcExe, dstExe);
  }
}

// Copy built app (out/, public/, package.json)
fs.mkdirSync(appDir, { recursive: true });
fs.cpSync(path.join(root, 'out'), path.join(appDir, 'out'), { recursive: true });
if (fs.existsSync(path.join(root, 'public'))) {
  fs.cpSync(path.join(root, 'public'), path.join(appDir, 'public'), { recursive: true });
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const prodPkg = {
  name: pkg.name,
  version: pkg.version,
  main: pkg.main,
  type: pkg.type,
  dependencies: pkg.dependencies,
};
fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify(prodPkg, null, 2));

if (fullRebuild) {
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
}

console.log(`[pack] Done! Launch: ${path.join(outDir, 'VeilBrowser.exe')}`);
