import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const BACKEND_DIR = path.join(ROOT_DIR, 'academiccore-face-engine', 'backend');

const isWindows = process.platform === 'win32';
const venvPython = isWindows
  ? path.join(BACKEND_DIR, '.venv', 'Scripts', 'python.exe')
  : path.join(BACKEND_DIR, '.venv', 'bin', 'python');

const pythonBin = existsSync(venvPython) ? venvPython : isWindows ? 'python' : 'python3';

const children = [];
let shuttingDown = false;

function pipeWithPrefix(stream, prefix, target) {
  let buffer = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      target.write(`${prefix} ${line}\n`);
    }
  });
  stream.on('end', () => {
    if (buffer.length > 0) {
      target.write(`${prefix} ${buffer}\n`);
      buffer = '';
    }
  });
}

function terminateChild(child) {
  if (!child || child.exitCode !== null || child.killed) {
    return;
  }
  if (isWindows && child.pid) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  process.stdout.write('\n[LAUNCHER] Shutting down Face Engine and Frontend...\n');
  for (const child of children) {
    terminateChild(child);
  }
  process.exit(exitCode);
}

function startService(name, command, args, options) {
  const child = spawn(command, args, {
    ...options,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);

  if (child.stdout) pipeWithPrefix(child.stdout, name, process.stdout);
  if (child.stderr) pipeWithPrefix(child.stderr, name, process.stderr);

  child.on('error', (err) => {
    process.stderr.write(`${name} Failed to start: ${err.message}\n`);
    shutdown(1);
  });

  child.on('exit', (code, signal) => {
    if (!shuttingDown) {
      process.stderr.write(
        `${name} Exited unexpectedly (code=${code ?? 'null'}, signal=${signal ?? 'none'}).\n`
      );
      shutdown(code && code !== 0 ? code : 1);
    }
  });

  return child;
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

if (!existsSync(BACKEND_DIR)) {
  process.stderr.write(`[FACE-ENGINE] Backend directory not found: ${BACKEND_DIR}\n`);
  process.exit(1);
}

function isPortListening(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

process.stdout.write('[LAUNCHER] Starting AcademicCore full stack (Frontend :3000 + API :3001 + Face Engine :8000)...\n');

const apiAlreadyRunning = await isPortListening(3001, '127.0.0.1');
if (apiAlreadyRunning) {
  process.stdout.write('[DEV-API] Port 3001 is already listening; skipping duplicate API startup.\n');
} else {
  const apiArgs = isWindows ? ['/d', '/s', '/c', 'npm run dev:api'] : ['run', 'dev:api'];
  startService(
    '[DEV-API]',
    isWindows ? process.env.ComSpec || 'cmd.exe' : 'npm',
    apiArgs,
    { cwd: ROOT_DIR, shell: false }
  );
}

startService(
  '[FACE-ENGINE]',
  pythonBin,
  ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8000'],
  { cwd: BACKEND_DIR, shell: false }
);

const frontendCmd = isWindows ? process.env.ComSpec || 'cmd.exe' : 'npm';
const frontendArgs = isWindows ? ['/d', '/s', '/c', 'npm run dev'] : ['run', 'dev'];

startService(
  '[FRONTEND]',
  frontendCmd,
  frontendArgs,
  { cwd: ROOT_DIR, shell: false }
);
