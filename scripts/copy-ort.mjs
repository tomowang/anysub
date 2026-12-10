import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

// 1. Copy ONNX Runtime Wasm/MJS binaries into public/ort/
const ortOutDir = join(rootDir, 'public', 'ort');
const transformersPkg = join(
  rootDir,
  'node_modules',
  '@huggingface',
  'transformers',
  'package.json',
);

if (!existsSync(transformersPkg)) {
  console.warn('[copy-ort] @huggingface/transformers not installed yet, skipping.');
} else {
  const transformersRequire = createRequire(realpathSync(transformersPkg));
  const ortEntryPath = transformersRequire.resolve('onnxruntime-web');
  const ortDistDir = dirname(ortEntryPath);

  mkdirSync(ortOutDir, { recursive: true });

  const files = readdirSync(ortDistDir).filter(
    (f) =>
      f.startsWith('ort-wasm-simd-threaded') &&
      (f.endsWith('.wasm') || f.endsWith('.mjs')),
  );

  for (const file of files) {
    cpSync(join(ortDistDir, file), join(ortOutDir, file));
  }

  console.log(`[copy-ort] Copied ${files.length} ONNX Runtime files to public/ort/`);
}

// 2. Copy Silero VAD v5 ONNX model into public/vad/
const vadModelSrc = join(
  rootDir,
  'node_modules',
  '@ricky0123',
  'vad-web',
  'dist',
  'silero_vad_v5.onnx',
);
const vadOutDir = join(rootDir, 'public', 'vad');

if (!existsSync(vadModelSrc)) {
  console.warn('[copy-ort] @ricky0123/vad-web not installed yet, skipping Silero VAD model.');
} else {
  mkdirSync(vadOutDir, { recursive: true });
  cpSync(vadModelSrc, join(vadOutDir, 'silero_vad_v5.onnx'));
  console.log('[copy-ort] Copied silero_vad_v5.onnx to public/vad/');
}
