import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const __dirname = resolve(fileURLToPath(new URL('.', import.meta.url)));
const repoRoot = resolve(__dirname, '..', '..');
const crocDir = join(repoRoot, 'croc');
const isWin = process.platform === 'win32';
const exeExt = isWin ? '.exe' : '';

const sizeMiB = Number(process.argv[2] ?? 1024);
const totalBytes = sizeMiB * 1024 * 1024;
const relayPort = Number(process.env.CROCMESH_BENCH_PORT ?? 19109);
const relayPorts = `${relayPort},${relayPort + 1},${relayPort + 2}`;
const relayAddr = `127.0.0.1:${relayPort}`;
const relayPass = 'crocmesh-bench-local';

function runProcess(cmd, args, opts = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(cmd, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      ...opts,
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', rejectPromise);
    child.on('close', (code) => {
      if (code === 0) {
        resolvePromise({ code, stderr });
      } else {
        rejectPromise(new Error(`${cmd} exited with code ${code}: ${stderr.slice(-400)}`));
      }
    });
  });
}

async function generateIncompressibleFile(filePath, byteLength) {
  const hash = createHash('sha256');
  const stream = createWriteStream(filePath);
  const chunkSize = 4 * 1024 * 1024;
  let remaining = byteLength;

  while (remaining > 0) {
    const size = Math.min(chunkSize, remaining);
    const buf = randomBytes(size);
    hash.update(buf);
    if (!stream.write(buf)) {
      await new Promise((r) => stream.once('drain', r));
    }
    remaining -= size;
  }

  await new Promise((resolveStream, rejectStream) => {
    stream.end((err) => (err ? rejectStream(err) : resolveStream()));
  });
  return hash.digest('hex');
}

async function sha256File(filePath) {
  const hash = createHash('sha256');
  const handle = await fs.open(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
    let offset = 0;
    while (true) {
      const { bytesRead } = await handle.read(buf, 0, buf.length, offset);
      if (bytesRead === 0) break;
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
      offset += bytesRead;
    }
  } finally {
    await handle.close();
  }
  return hash.digest('hex');
}

async function main() {
  const workDir = await fs.mkdtemp(join(tmpdir(), 'crocmesh-bench-'));
  const sendDir = join(workDir, 'send');
  const recvDir = join(workDir, 'recv');
  await fs.mkdir(sendDir, { recursive: true });
  await fs.mkdir(recvDir, { recursive: true });

  const crocBin = join(workDir, `croc${exeExt}`);
  const srcFile = join(sendDir, `bench-${sizeMiB}MiB.bin`);
  const dstFile = join(recvDir, `bench-${sizeMiB}MiB.bin`);

  let relayProc;
  let senderProc;

  try {
    console.log(`[bench] building croc binary (${process.platform}/${process.arch})...`);
    await runProcess('go', ['build', '-o', crocBin, '.'], { cwd: crocDir });

    console.log(`[bench] generating ${sizeMiB} MiB incompressible random file...`);
    const genStart = performance.now();
    const srcHash = await generateIncompressibleFile(srcFile, totalBytes);
    const genSec = ((performance.now() - genStart) / 1000).toFixed(2);
    console.log(`[bench] generated in ${genSec}s`);

    relayProc = spawn(
      crocBin,
      ['--pass', relayPass, 'relay', '--host', '127.0.0.1', '--ports', relayPorts],
      { stdio: ['ignore', 'ignore', 'ignore'] },
    );
    await new Promise((r) => setTimeout(r, 1200));

    // Ephemeral one-time code; never printed to logs.
    const secretCode = `bench-${randomBytes(8).toString('hex')}`;
    const commonArgs = [
      '--relay',
      relayAddr,
      '--relay6=',
      '--pass',
      relayPass,
      '--yes',
      '--overwrite',
      '--ignore-stdin',
      '--disable-clipboard',
      '--no-update-check',
      '--no-compress',
    ];

    senderProc = spawn(
      crocBin,
      [...commonArgs, 'send', '--no-local', '--code', secretCode, srcFile],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    await new Promise((r) => setTimeout(r, 1500));

    const startTime = performance.now();
    const startCpu = process.cpuUsage();

    await runProcess(crocBin, commonArgs, {
      cwd: recvDir,
      env: { ...process.env, CROC_SECRET: secretCode },
    });

    await new Promise((resolveSender) => {
      if (senderProc.exitCode !== null) return resolveSender();
      senderProc.once('close', resolveSender);
      setTimeout(resolveSender, 5000);
    });

    const elapsedSec = (performance.now() - startTime) / 1000;
    const cpuDelta = process.cpuUsage(startCpu);
    const memUsage = process.memoryUsage();
    const dstStat = await fs.stat(dstFile);
    const dstHash = await sha256File(dstFile);
    const hashMatch = srcHash === dstHash;
    const throughputMiBs = sizeMiB / elapsedSec;

    const result = {
      platform: `${process.platform}/${process.arch}`,
      nodeVersion: process.version,
      sizeMiB,
      senderBytes: totalBytes,
      receiverBytes: dstStat.size,
      elapsedSeconds: Number(elapsedSec.toFixed(3)),
      throughputMiBPerSec: Number(throughputMiBs.toFixed(2)),
      harnessRssMiB: Number((memUsage.rss / (1024 * 1024)).toFixed(2)),
      harnessCpuMs: Number(((cpuDelta.user + cpuDelta.system) / 1000).toFixed(2)),
      hashMatch,
    };

    console.log(JSON.stringify(result, null, 2));
    if (!hashMatch) {
      process.exitCode = 1;
    }
  } finally {
    if (senderProc && senderProc.exitCode === null) senderProc.kill();
    if (relayProc && relayProc.exitCode === null) relayProc.kill();
    await new Promise((r) => setTimeout(r, 300));
    await fs.rm(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[bench] failed:', err.message);
  process.exit(1);
});
