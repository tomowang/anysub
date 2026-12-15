import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

// 1. Copy only the ONNX Runtime Wasm/MJS pair referenced by ort.webgpu.min.mjs into public/ort/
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

  // Detect the exact WASM loader referenced by ort.webgpu.min.mjs
  const webgpuEntryPath = join(ortDistDir, 'ort.webgpu.min.mjs');
  let baseName = 'ort-wasm-simd-threaded.asyncify';
  if (existsSync(webgpuEntryPath)) {
    const src = readFileSync(webgpuEntryPath, 'utf8');
    const match = src.match(/(ort-wasm-simd-threaded(?:\.[a-z0-9]+)?)\.mjs/);
    if (match?.[1]) {
      baseName = match[1];
    }
  }

  const requiredFiles = [`${baseName}.mjs`, `${baseName}.wasm`];
  const availableFiles = new Set(readdirSync(ortDistDir));
  const missingFiles = requiredFiles.filter((f) => !availableFiles.has(f));
  if (missingFiles.length > 0) {
    throw new Error(
      `[copy-ort] Missing expected ONNX Runtime files in ${ortDistDir}: ${missingFiles.join(', ')}`,
    );
  }

  rmSync(ortOutDir, { recursive: true, force: true });
  mkdirSync(ortOutDir, { recursive: true });

  for (const file of requiredFiles) {
    cpSync(join(ortDistDir, file), join(ortOutDir, file));
  }

  console.log(
    `[copy-ort] Copied ${requiredFiles.join(', ')} to public/ort/`,
  );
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
