# Contributing to VeilBrowser

Thanks for contributing to **VeilBrowser**!

## Development Setup

```powershell
git clone https://github.com/kevji1337/VeilBrowser.git
cd VeilBrowser
npm install
npm run dev
```

## Before Opening a Pull Request

1. Run TypeScript checks: `npm run typecheck`
2. Run automated tests: `npm test`
3. Verify the Electron build compiles: `npm run build`
4. If you touched `src/engines/`, `src/core/fingerprint.ts`, or `src/core/proxy-tunnel.ts`, run the live Chrome antidetect audit:
   ```powershell
   node scripts/live-audit.js
   ```
5. Never commit runtime data (`data/`, `dist/`, `out/`, `.env`).
