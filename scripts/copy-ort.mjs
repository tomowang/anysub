import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const outDir = join(rootDir, 'public', 'ort');

// Resolve onnxruntime-web relative to @huggingface/transformers so pnpm's strict layout works
const transformersPkg = join(
  rootDir,
  'node_modules',
  '@huggingface',
  'transformers',
  'package.json',
);

if (!existsSync(transformersPkg)) {
  console.warn('[copy-ort] @huggingface/transformers not installed yet, skipping.');
  process.exit(0);
}

const transformersRequire = createRequire(realpathSync(transformersPkg));
const ortEntryPath = transformersRequire.resolve('onnxruntime-web');
const ortDistDir = dirname(ortEntryPath);

mkdirSync(outDir, { recursive: true });

const files = readdirSync(ortDistDir).filter(
  (f) => f.startsWith('ort-wasm-simd-threaded') && (f.endsWith('.wasm') || f.endsWith('.mjs')),
);

for (const file of files) {
  cpSync(join(ortDistDir, file), join(outDir, file));
}

console.log(`[copy-ort] Copied ${files.length} ONNX Runtime files to public/ort/`);
