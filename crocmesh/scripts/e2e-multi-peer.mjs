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

const payloadBytes = Number(process.argv[2] ?? 4 * 1024 * 1024);
const relayPort = Number(process.env.CROCMESH_E2E_PORT ?? 19309);
const relayPorts = Array.from({ length: 8 }, (_, i) => relayPort + i).join(',');
const relayAddr = `127.0.0.1:${relayPort}`;
const relayPass = 'crocmesh-task108-local';

function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function makeUniqueCode(tag) {
  // Unique random prefix avoids Croc relay room-ID collisions; never log this value.
  return `${randomBytes(3).toString('hex')}-${tag}-${randomBytes(6).toString('hex')}`;
}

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
      else rejectPromise(new Error(`${cmd} failed (exit ${code}): ${output.slice(-400)}`));
    });
  });
}

function commonArgs(noCompress = true) {
  const args = [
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
  ];
  if (noCompress) args.push('--no-compress');
  return args;
}

async function runSinglePeerTransfer({
  crocBin,
  srcFile,
  recvDir,
  tag,
  expectedHash,
  noCompress = true,
  activeProcs,
}) {
  await fs.mkdir(recvDir, { recursive: true });
  const code = makeUniqueCode(tag);
  const args = commonArgs(noCompress);

  const sender = spawn(
    crocBin,
    [...args, 'send', '--no-local', srcFile],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CROC_SECRET: code },
    },
  );
  activeProcs.add(sender);
  await waitForSenderReady(sender);

  await runProcess(crocBin, args, {
    cwd: recvDir,
    env: { ...process.env, CROC_SECRET: code },
  });

  const received = await fs.readFile(join(recvDir, 'payload.bin'));
  const actualHash = sha256Buffer(received);
  if (actualHash !== expectedHash) {
    throw new Error(`${tag} hash mismatch`);
  }
  return { tag, bytes: received.length, hashMatch: true };
}

async function main() {
  const workDir = await fs.mkdtemp(join(tmpdir(), 'crocmesh-task108-'));
  const sendDir = join(workDir, 'send');
  await fs.mkdir(sendDir, { recursive: true });

  const crocBin = join(workDir, `croc${exeExt}`);
  const srcFile = join(sendDir, 'payload.bin');
  const payload = randomBytes(payloadBytes);
  await fs.writeFile(srcFile, payload);
  const expectedHash = sha256Buffer(payload);

  const activeProcs = new Set();
  let relayProc;

  try {
    console.log(`[task-108] building croc binary (${process.platform}/${process.arch})...`);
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
        '200',
        '--room-join-limit',
        '200',
      ],
      { stdio: ['ignore', 'ignore', 'ignore'] },
    );
    await new Promise((r) => setTimeout(r, 1200));

    // Scenario 1: 1 -> 3 concurrent isolated fan-out
    console.log('[task-108] Scenario 1: 1 -> 3 concurrent fan-out...');
    const fanoutResults = await Promise.all([
      runSinglePeerTransfer({
        crocBin,
        srcFile,
        recvDir: join(workDir, 's1-peer1'),
        tag: 's1p1',
        expectedHash,
        activeProcs,
      }),
      runSinglePeerTransfer({
        crocBin,
        srcFile,
        recvDir: join(workDir, 's1-peer2'),
        tag: 's1p2',
        expectedHash,
        activeProcs,
      }),
      runSinglePeerTransfer({
        crocBin,
        srcFile,
        recvDir: join(workDir, 's1-peer3'),
        tag: 's1p3',
        expectedHash,
        activeProcs,
      }),
    ]);

    // Scenario 2: Peer B cancels/disconnects mid-session; Peers A & C must still complete cleanly
    console.log('[task-108] Scenario 2: isolated peer cancel/disconnect...');
    const peerAComplete = runSinglePeerTransfer({
      crocBin,
      srcFile,
      recvDir: join(workDir, 's2-peerA'),
      tag: 's2pA',
      expectedHash,
      activeProcs,
    });
    const peerCComplete = runSinglePeerTransfer({
      crocBin,
      srcFile,
      recvDir: join(workDir, 's2-peerC'),
      tag: 's2pC',
      expectedHash,
      activeProcs,
    });

    // Spawn Peer B sender, wait until room opens, then abruptly cancel it (no receiver completes).
    const cancelledCode = makeUniqueCode('s2pB');
    const cancelledSender = spawn(
      crocBin,
      [...commonArgs(true), 'send', '--no-local', srcFile],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, CROC_SECRET: cancelledCode },
      },
    );
    activeProcs.add(cancelledSender);
    await waitForSenderReady(cancelledSender);
    cancelledSender.kill();
    const peerBCancelled = true;

    const [peerAResult, peerCResult] = await Promise.all([peerAComplete, peerCComplete]);

    // Scenario 3: Retry cancelled Peer B with a fresh CSPRNG code without touching Peer A/C outputs
    console.log('[task-108] Scenario 3: retry Peer B with fresh code...');
    const peerBRetryResult = await runSinglePeerTransfer({
      crocBin,
      srcFile,
      recvDir: join(workDir, 's2-peerB-retry'),
      tag: 's3pB',
      expectedHash,
      activeProcs,
    });
    // Confirm Peer A output remains intact after Peer B retry.
    const peerAStillValid =
      sha256Buffer(await fs.readFile(join(workDir, 's2-peerA', 'payload.bin'))) === expectedHash;
    if (!peerAStillValid) {
      throw new Error('Peer A output was unexpectedly altered during Peer B retry');
    }

    // Scenario 4: Legacy CLI 1:1 regression (default compression enabled)
    console.log('[task-108] Scenario 4: legacy CLI 1:1 regression...');
    const legacyResult = await runSinglePeerTransfer({
      crocBin,
      srcFile,
      recvDir: join(workDir, 's4-legacy'),
      tag: 's4lg',
      expectedHash,
      noCompress: false,
      activeProcs,
    });

    const summary = {
      platform: `${process.platform}/${process.arch}`,
      payloadBytes,
      scenario1_fanout_1_to_3: fanoutResults,
      scenario2_cancel_isolation: {
        peerBCancelled,
        peerA: peerAResult,
        peerC: peerCResult,
      },
      scenario3_retry_fresh_code: {
        peerBRetry: peerBRetryResult,
        peerAUnchanged: peerAStillValid,
      },
      scenario4_legacy_cli_1_to_1: legacyResult,
    };

    console.log(JSON.stringify(summary, null, 2));
  } finally {
    for (const proc of activeProcs) {
      if (proc.exitCode === null) proc.kill();
    }
    if (relayProc && relayProc.exitCode === null) relayProc.kill();
    await new Promise((r) => setTimeout(r, 300));
    await fs.rm(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[task-108] failed:', err.message);
  process.exit(1);
});
