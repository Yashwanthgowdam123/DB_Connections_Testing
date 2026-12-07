import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';

const args = process.argv.slice(2);
let port = process.env.PORT || '3000';
let host = '0.0.0.0';

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if ((arg === '--port' || arg === '-p') && args[i + 1]) {
    port = args[++i];
  } else if (arg.startsWith('--port=')) {
    port = arg.slice('--port='.length);
  } else if ((arg === '--host' || arg === '-H' || arg === '--hostname') && args[i + 1]) {
    host = args[++i];
  } else if (arg.startsWith('--host=')) {
    host = arg.slice('--host='.length);
  }
}

const rootDir = path.resolve(import.meta.dirname, '..');
const lockFile = path.join(rootDir, '.next', 'dev', 'lock');
if (fs.existsSync(lockFile)) {
  try {
    fs.rmSync(lockFile, { force: true });
  } catch {
    // Ignore if lock cannot be removed
  }
}

const nextBin = path.join(rootDir, 'node_modules', 'next', 'dist', 'bin', 'next');

const child = spawn(process.execPath, [nextBin, 'dev', '-p', port, '-H', host], {
  stdio: 'inherit',
  env: process.env,
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    child.kill(sig);
  });
}

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 0);
  }
});
