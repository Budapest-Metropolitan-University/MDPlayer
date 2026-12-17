// MDPlayer csomag készítése egy adott rendszerre.
//   node scripts/build.mjs --platform win32  --arch x64     (Windows)
//   node scripts/build.mjs --platform darwin --arch x64     (Intel Mac)
//   node scripts/build.mjs --platform darwin --arch arm64   (Apple Silicon Mac)
// Az eredmény a dist/ mappába kerül, zip-ként is (--no-zip: zip nélkül).
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : def; };
const platform = arg('platform', process.platform);
const arch = arg('arch', process.arch);
const makeZip = !process.argv.includes('--no-zip');
const host = process.platform;
const LABEL = { 'win32-x64': 'Windows', 'darwin-x64': 'Mac-Intel', 'darwin-arm64': 'Mac-AppleSilicon', 'linux-x64': 'Linux' }[`${platform}-${arch}`];
if (!LABEL) { console.error(`Nem támogatott cél: ${platform}-${arch}`); process.exit(1); }

const dist = path.join(root, 'dist');
const work = path.join(dist, `.work-${platform}-${arch}`);
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });
const log = m => console.log('›', m);

// 1. pdf.js a helyére
execFileSync(process.execPath, [path.join(root, 'scripts', 'copy-libs.mjs')], { stdio: 'inherit' });

// 2. a csomagolandó program összeállítása
const stage = path.join(work, 'app');
fs.cpSync(path.join(root, 'src'), path.join(stage, 'src'), { recursive: true });
fs.mkdirSync(path.join(stage, 'build'), { recursive: true });
fs.copyFileSync(path.join(root, 'build', 'icon.png'), path.join(stage, 'build', 'icon.png'));
const { name, productName, version, description, author, license } = pkg;
fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({ name, productName, version, description, main: 'src/main.js', author, license }, null, 2));

// 3. az átkódoló (FFmpeg) letöltése a célrendszerhez
const ffTag = require('ffmpeg-static/package.json')['ffmpeg-static']['binary-release-tag'];
const ffBase = `https://github.com/eugeneware/ffmpeg-static/releases/download/${ffTag}`;
const binDir = path.join(work, 'bin');
fs.mkdirSync(binDir, { recursive: true });
const cache = path.join(dist, '.ffmpeg-cache', `${ffTag}-${platform}-${arch}`);
fs.mkdirSync(cache, { recursive: true });

function download(url, dest, gunzip = false) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'mdplayer-build' } }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode)) { res.resume(); return download(new URL(res.headers.location, url).href, dest, gunzip).then(resolve, reject); }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`${url}: HTTP ${res.statusCode}`)); }
      const out = fs.createWriteStream(dest + '.tmp');
      (gunzip ? res.pipe(zlib.createGunzip()) : res).pipe(out);
      out.on('finish', () => { fs.renameSync(dest + '.tmp', dest); resolve(); });
      out.on('error', reject);
    }).on('error', reject);
  });
}
const exe = platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
const cachedBin = path.join(cache, exe);
if (!fs.existsSync(cachedBin)) {
  log(`FFmpeg letöltése (${platform}-${arch})…`);
  await download(`${ffBase}/ffmpeg-${platform}-${arch}.gz`, cachedBin, true);
  await download(`${ffBase}/${platform}-${arch}.LICENSE`, path.join(cache, 'ffmpeg.LICENSE'));
}
fs.copyFileSync(cachedBin, path.join(binDir, exe));
fs.chmodSync(path.join(binDir, exe), 0o755);
fs.copyFileSync(path.join(cache, 'ffmpeg.LICENSE'), path.join(binDir, 'ffmpeg.LICENSE'));

// 4. csomagolás
const { packager } = await import('@electron/packager');
const opts = {
  dir: stage, name: 'MDPlayer', platform, arch, out: work, overwrite: true, asar: true,
  electronVersion: pkg.devDependencies.electron.replace(/^[^\d]*/, ''),
  appVersion: version, extraResource: [binDir], prune: false, quiet: true,
  appCopyright: '© METU Média Design'
};
if (platform === 'darwin') {
  Object.assign(opts, { icon: path.join(root, 'build', 'icon.icns'), appBundleId: 'hu.metu.mdplayer', extendInfo: path.join(root, 'build', 'extend.plist') });
}
if (platform === 'win32') {
  if (host === 'win32') {
    Object.assign(opts, { icon: path.join(root, 'build', 'icon.ico'), win32metadata: { CompanyName: 'METU Média Design', FileDescription: 'MDPlayer', ProductName: 'MDPlayer', OriginalFilename: 'MDPlayer.exe', InternalName: 'MDPlayer' } });
  } else {
    log('Figyelem: Windows-ikon csak Windowson építve kerül a programba.');
  }
}
log(`Csomagolás: ${LABEL}…`);
const [outDir] = await packager(opts);

// 5. végső mappa: MDPlayer/ + Pelda/ + OLVASS_EL.txt
const finalRoot = path.join(work, 'final');
const finalDir = path.join(finalRoot, 'MDPlayer');
fs.mkdirSync(finalRoot, { recursive: true });
if (platform === 'darwin') {
  fs.mkdirSync(finalDir, { recursive: true });
  execFileSync('cp', ['-a', path.join(outDir, 'MDPlayer.app'), finalDir]);
  if (host === 'darwin') {
    log('Helyi (ad-hoc) aláírás…');
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', path.join(finalDir, 'MDPlayer.app')], { stdio: 'inherit' });
  }
} else {
  fs.renameSync(outDir, finalDir);
}
fs.cpSync(path.join(root, 'pelda'), path.join(finalDir, 'Pelda'), { recursive: true });
let readme = fs.readFileSync(path.join(root, 'docs', platform === 'darwin' ? 'OLVASS_EL_Mac.txt' : 'OLVASS_EL_Windows.txt'), 'utf8');
if (platform === 'win32') readme = readme.replace(/\r?\n/g, '\r\n');
fs.writeFileSync(path.join(finalDir, 'OLVASS_EL.txt'), readme);

// 6. zip
const zipName = `MDPlayer-${LABEL}-${version}.zip`;
const zipPath = path.join(dist, zipName);
fs.rmSync(zipPath, { force: true });
if (makeZip) {
  log(`Tömörítés: ${zipName}…`);
  if (host === 'darwin') execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', finalDir, zipPath]);
  else if (host === 'win32') execFileSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${finalDir}' -DestinationPath '${zipPath}' -CompressionLevel Optimal`], { stdio: 'inherit' });
  else execFileSync('zip', ['-qry', '-9', zipPath, 'MDPlayer'], { cwd: finalRoot });
  log(`Kész: dist/${zipName}`);
} else {
  log(`Kész: ${finalDir}`);
}
