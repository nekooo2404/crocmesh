import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = resolve(fileURLToPath(new URL('.', import.meta.url)));
const repoRoot = resolve(__dirname, '..', '..');
const crocDir = join(repoRoot, 'croc');
const isWin = process.platform === 'win32';
const exeExt = isWin ? '.exe' : '';

const peerCount = Number(process.argv[2] ?? 3);
const payloadBytes = Number(process.argv[3] ?? 2 * 1024 * 1024);
const relayPort = Number(process.env.CROCMESH_E2E_PORT ?? 19209);
const relayPorts = Array.from({ length: 6 }, (_, i) => relayPort + i).join(',');
const relayAddr = `127.0.0.1:${relayPort}`;
const relayPass = 'crocmesh-e2e-local';

function waitForSenderReady(senderProc, timeoutMs = 15000) {
  return new Promise((resolveReady, rejectReady) => {
    let buffer = '';
    const timer = setTimeout(() => {
      rejectReady(new Error(`Sender did not become ready within ${timeoutMs}ms`));
    }, timeoutMs);

    const onData = (chunk) => {
      buffer += chunk.toString();
      if (buffer.includes('On the other computer')) {
        clearTimeout(timer);
        senderProc.stdout?.off('data', onData);
        senderProc.stderr?.off('data', onData);
        resolveReady();
      }
    };

    senderProc.stdout?.on('data', onData);
    senderProc.stderr?.on('data', onData);
    senderProc.once('exit', (code) => {
      clearTimeout(timer);
      rejectReady(new Error(`Sender exited prematurely with code ${code}`));
    });
  });
}

function runProcess(cmd, args, opts = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(cmd, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      ...opts,
    });
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      output += chunk.toString();
    });
    child.on('error', rejectPromise);
    child.on('close', (code) => {
      if (code === 0) resolvePromise();
      else rejectPromise(new Error(`${cmd} failed (exit ${code}): ${output.slice(-500)}`));
    });
  });
}

function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

async function main() {
  const workDir = await fs.mkdtemp(join(tmpdir(), 'crocmesh-e2e-'));
  const sendDir = join(workDir, 'send');
  await fs.mkdir(sendDir, { recursive: true });

  const crocBin = join(workDir, `croc${exeExt}`);
  const srcFile = join(sendDir, 'payload.bin');
  const payload = randomBytes(payloadBytes);
  await fs.writeFile(srcFile, payload);
  const expectedHash = sha256Buffer(payload);

  let relayProc;
  const senderProcs = [];

  try {
    console.log(`[e2e] building croc binary (${process.platform}/${process.arch})...`);
    await runProcess('go', ['build', '-o', crocBin, '.'], { cwd: crocDir });

    relayProc = spawn(
      crocBin,
      [
        '--pass',
        relayPass,
        'relay',
        '--host',
        '127.0.0.1',
        '--ports',
        relayPorts,
        '--source-join-limit',
        '100',
        '--room-join-limit',
        '100',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    await new Promise((r) => setTimeout(r, 1200));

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

    console.log(`[e2e] starting 1 -> ${peerCount} isolated Croc sessions (${payloadBytes} bytes each)...`);

    const peerTasks = Array.from({ length: peerCount }, async (_, idx) => {
      const peerId = `peer-${idx + 1}`;
      const recvDir = join(workDir, peerId);
      await fs.mkdir(recvDir, { recursive: true });

      // Distinct random-prefix secret per peer (Croc derives relay room from prefix; never logged).
      const code = `${randomBytes(3).toString('hex')}-p${idx + 1}-${randomBytes(6).toString('hex')}`;
      const sender = spawn(
        crocBin,
        [...commonArgs, 'send', '--no-local', '--code', code, srcFile],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );
      senderProcs.push(sender);
      await waitForSenderReady(sender);

      await runProcess(crocBin, commonArgs, {
        cwd: recvDir,
        env: { ...process.env, CROC_SECRET: code },
      });

      const received = await fs.readFile(join(recvDir, 'payload.bin'));
      const actualHash = sha256Buffer(received);
      if (actualHash !== expectedHash) {
        throw new Error(`${peerId} hash mismatch: expected ${expectedHash}, got ${actualHash}`);
      }
      return { peerId, bytes: received.length, hashMatch: true };
    });

    const results = await Promise.all(peerTasks);
    console.log(JSON.stringify({ platform: `${process.platform}/${process.arch}`, peerCount, results }, null, 2));
  } finally {
    for (const s of senderProcs) {
      if (s.exitCode === null) s.kill();
    }
    if (relayProc && relayProc.exitCode === null) relayProc.kill();
    await new Promise((r) => setTimeout(r, 300));
    await fs.rm(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[e2e] failed:', err.message);
  process.exit(1);
});
