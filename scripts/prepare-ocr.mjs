import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const assets = new URL('../public/ocr/', import.meta.url);
await mkdir(assets, { recursive: true });

const files = [
    ['tesseract.js/dist/worker.min.js', 'worker.min.js'],
    ['tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'],
    ['tesseract.js-core/tesseract-core-lstm.wasm', 'tesseract-core-lstm.wasm'],
];
for (const code of ['eng', 'tur', 'deu']) {
    files.push([`@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`, `${code}.traineddata.gz`]);
}

await Promise.all(files.map(([source, name]) => copyFile(require.resolve(source), new URL(name, assets))));
