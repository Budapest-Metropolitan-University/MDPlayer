// A PDF-megjelenítő (pdf.js) fájljait bemásolja a program mappájába (src/app/lib).
// Az "npm install" után magától lefut.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = path.join(root, 'node_modules', 'pdfjs-dist');
const to = path.join(root, 'src', 'app', 'lib');

if (!fs.existsSync(from)) { console.log('pdfjs-dist nincs telepítve, kihagyom.'); process.exit(0); }
fs.rmSync(to, { recursive: true, force: true });
fs.mkdirSync(to, { recursive: true });
for (const f of ['pdf.mjs', 'pdf.worker.mjs']) fs.copyFileSync(path.join(from, 'build', f), path.join(to, f));
for (const d of ['cmaps', 'standard_fonts']) fs.cpSync(path.join(from, d), path.join(to, d), { recursive: true });
console.log('pdf.js bemásolva: src/app/lib');
