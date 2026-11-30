// electron-builder afterPack: ad-hoc sign the whole bundle (no Apple identity), so codesign --strict passes and
// Gatekeeper offers "Open Anyway" instead of calling the app damaged.
const { execFileSync } = require('child_process');
const path = require('path');
exports.default = async (ctx) => {
  const app = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
};
