const fs = require('node:fs');
const path = require('node:path');
const { rcedit } = require('rcedit');

async function generateIcoIfNeeded(root) {
  const pngPath = path.join(root, 'public', 'avatar.png');
  const icoPath = path.join(root, 'public', 'avatar.ico');
  if (!fs.existsSync(pngPath)) return null;

  const needGen =
    !fs.existsSync(icoPath) ||
    fs.statSync(pngPath).mtimeMs > fs.statSync(icoPath).mtimeMs;

  if (needGen) {
    const mod = await import('png-to-ico');
    const pngToIco = mod.default || mod;
    const buf = await pngToIco(pngPath);
    fs.writeFileSync(icoPath, buf);
    console.log('[pack] Generated public/avatar.ico');
  }
  return icoPath;
}

async function main() {
  const root = process.cwd();
  const electronDist = path.join(root, 'node_modules', 'electron', 'dist');
  const outDir = path.join(root, 'dist', 'VeilBrowser');
  const appDir = path.join(outDir, 'resources', 'app');
  const dstExe = path.join(outDir, 'VeilBrowser.exe');

  console.log('[pack] Preparing dist/VeilBrowser...');
  const icoPath = await generateIcoIfNeeded(root);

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
      'rcedit',
      'png-to-ico',
    ]);

    const srcModules = path.join(root, 'node_modules');
    const dstModules = path.join(appDir, 'node_modules');
    fs.mkdirSync(dstModules, { recursive: true });

    for (const entry of fs.readdirSync(srcModules)) {
      if (entry.startsWith('.')) continue;
      if (skipPkgs.has(entry)) continue;
      fs.cpSync(path.join(srcModules, entry), path.join(dstModules, entry), { recursive: true });
    }

    // Embed Windows .exe icon and PE version info
    if (icoPath && fs.existsSync(dstExe)) {
      await rcedit(dstExe, {
        icon: icoPath,
        'version-string': {
          ProductName: 'VeilBrowser',
          FileDescription: 'VeilBrowser — Local Antidetect Browser',
          OriginalFilename: 'VeilBrowser.exe',
          InternalName: 'VeilBrowser',
          CompanyName: 'VeilBrowser',
        },
        'file-version': pkg.version,
        'product-version': pkg.version,
      });
      console.log('[pack] Embedded avatar.ico into VeilBrowser.exe');

      // Notify Windows Explorer to flush its icon cache
      try {
        const { execFileSync } = require('node:child_process');
        execFileSync('powershell.exe', [
          '-NoProfile',
          '-Command',
          'Add-Type -Namespace Win32 -Name Shell -MemberDefinition "[DllImport(\\"shell32.dll\\")] public static extern void SHChangeNotify(int eventId, int flags, IntPtr item1, IntPtr item2);"; [Win32.Shell]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)',
        ]);
      } catch {
        // non-fatal
      }
    }
  } else if (icoPath) {
    console.log('[pack] Note: close VeilBrowser.exe and re-run npm run pack:win to update the .exe icon.');
  }

  console.log(`[pack] Done! Launch: ${dstExe}`);
}

main().catch((err) => {
  console.error('[pack] Failed:', err);
  process.exit(1);
});
