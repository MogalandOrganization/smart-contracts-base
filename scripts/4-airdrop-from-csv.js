// cSpell:ignore moga airdrop sepolia nonce nonces gwei sha
// Sends the MOGA airdrop (plain ERC20 transfers from the owner wallet) from the CSV built by script 39.
//
// Safety design
//   - Dry run by default: every check and a scan of the chain run, nothing is sent. `--confirm` sends.
//   - Only Base (8453), Base Sepolia (84532) and a local node (31337) are accepted. Never EDU Chain.
//     On Base mainnet, `--confirm` also needs `--mainnet`.
//   - The CSV must match its SHA-256 (SHA256SUMS or checksums.txt next to it) and the totals of summary.json.
//   - Idempotent by construction. A recipient counts as paid when the owner has sent it a transfer, NOT from its
//     balance: recipients can move their tokens as soon as they receive them (a balance of 0 does not mean "not paid").
//     Evidence of a payment: the Transfer events emitted by the token from the owner since the deployment block
//     (deployments/<chainId>.json), plus the ledger entries whose transaction receipt is successful (in case the RPC
//     node lags behind for the events).
//       no payment                       -> pending, will be sent
//       one payment of the CSV amount    -> already paid, skipped
//       anything else                    -> "unexpected": the script stops and sends nothing
//     So after a crash, a timeout or a manual stop, a re-run never pays anyone twice.
//   - It refuses to start while the owner wallet has transactions waiting in the mempool.
//   - Explicit nonces, explicit EIP-1559 fees (the fixed `gasPrice` of hardhat.config.js is NOT used),
//     a fee cap (`--max-fee-gwei`), batches that are confirmed before the next one starts.
//   - Audit trail, written next to the CSV (docs/snapshot): airdrop-progress-<chainId>.jsonl (append-only: a line is written right after each transaction
//     is sent, so a crash loses nothing) and airdrop-report-<chainId>.json (final state of every recipient).
//
// Usage. The token is the NEW MogaToken on Base: --token <address>, or MOGA_CONTRACT from .env when --token is omitted.
//   The address used is always printed, and checked against deployments/<chainId>.json when that record exists.
//   HARDHAT_NETWORK=base_sepolia node scripts/4-airdrop-from-csv.js --token 0x...                    # dry run
//   HARDHAT_NETWORK=base_sepolia node scripts/4-airdrop-from-csv.js --token 0x... --confirm --limit 3 # 3 transfers
//   HARDHAT_NETWORK=base_mainnet node scripts/4-airdrop-from-csv.js --token 0x... --confirm --mainnet
// Options: --csv <path> (default docs/snapshot/airdrop.csv), --limit <n>, --batch <n> (default 20),
//          --logs-rpc <url> (or BASE_LOGS_RPC_URL in .env): endpoint used only to read the Transfer events. Alchemy's
//          free plan accepts 10 blocks per query, a public endpoint such as https://base-rpc.publicnode.com is faster.
//          Sending and receipts always use the network of hardhat.config.js.
//          --max-fee-gwei <x> (default 0.1), --tip-gwei <x> (default 0.001)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatEther, formatUnits, getAddress, id, JsonRpcProvider, parseUnits, zeroPadValue } from 'ethers';
import hre from 'hardhat';
import dotenv from 'dotenv';
dotenv.config({ quiet: true });

const dir = path.dirname(fileURLToPath(import.meta.url));
const CSV_HEADER = 'address,amount_moga,amount_wei,liquid_wei,staked_net_wei';
const DUST = 10n ** 15n; // 0.001 MOGA, same threshold as script 39
const ALLOWED_CHAINS = { 8453: 'Base mainnet', 84532: 'Base Sepolia', 31337: 'local Hardhat node' };
// EDU Chain addresses that must never receive tokens (same classification as script 39).
const DENYLIST = new Set(
    [
        '0xDA0335BD2619ab6498993979d1428B33698Aa0AC', // owner wallet (the sender)
        '0x1e0fCa986bd8de53D957064e112019d7AeA44C32', // MogaStaking
        '0xCB3a4565c24eeF6A5C5F9394515693eFAa952840', // Open Campus Safe (handled manually)
        '0xC1271509Ff1bC288932a6EAA9E046658Ff480D5c', // ThrustPad launch contract
        '0xDd6421EBf5bFD929375D112c16C50D186bc1448c', // SailFish pool
        '0xB602dc52503389704137f3Bb9377D5a140fC7960', // SailFish pool 2
        '0x79cc7deA5eE05735a7503A32Dc4251C7f79F3Baf', // SailFish position manager
        '0x963A7f4eB46967A9fd3dFbabD354fC294FA2BF5C', // SailFish factory
    ].map((a) => a.toLowerCase()),
);
const TOKEN_ABI = [
    'function name() view returns (string)',
    'function symbol() view returns (string)',
    'function decimals() view returns (uint8)',
    'function totalSupply() view returns (uint256)',
    'function owner() view returns (address)',
    'function balanceOf(address) view returns (uint256)',
    'function transfer(address,uint256) returns (bool)',
];
const fmt = (wei) => formatUnits(wei, 18);
const TRANSFER_TOPIC = id('Transfer(address,address,uint256)');

function parseArgs(argv) {
    const options = { token: null, csv: path.join(dir, '..', 'docs', 'snapshot', 'airdrop.csv'), limit: Infinity, batch: 20, maxFeeGwei: '0.1', tipGwei: '0.001', confirm: false, mainnet: false, logsRpc: null };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        const value = () => {
            const v = argv[++i];
            if (v === undefined || v.startsWith('--')) throw new Error(`${arg} needs a value`);
            return v;
        };
        switch (arg) {
            case '--token': options.token = value(); break;
            case '--csv': options.csv = path.resolve(value()); break;
            case '--limit': options.limit = Number(value()); break;
            case '--batch': options.batch = Number(value()); break;
            case '--max-fee-gwei': options.maxFeeGwei = value(); break;
            case '--tip-gwei': options.tipGwei = value(); break;
            case '--confirm': options.confirm = true; break;
            case '--mainnet': options.mainnet = true; break;
            case '--logs-rpc': options.logsRpc = value(); break;
            default: throw new Error(`Unknown argument: ${arg}`);
        }
    }
    if (!options.token && process.env.MOGA_CONTRACT) {
        options.token = process.env.MOGA_CONTRACT;
        options.tokenSource = 'MOGA_CONTRACT in .env';
    }
    if (!options.token) throw new Error('The token address is required: --token <address>, or MOGA_CONTRACT in .env');
    options.tokenSource = options.tokenSource ?? '--token';
    options.token = getAddress(options.token);
    if (options.limit !== Infinity && (!Number.isInteger(options.limit) || options.limit < 1)) throw new Error('--limit must be a positive integer');
    if (!Number.isInteger(options.batch) || options.batch < 1 || options.batch > 100) throw new Error('--batch must be an integer between 1 and 100');
    return options;
}

function loadCsv(csvPath) {
    const bytes = fs.readFileSync(csvPath);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    // 1. Checksum published next to the CSV
    const base = path.basename(csvPath);
    const names = new Set([base, `39-${base}`]);
    const checksumFile = ['SHA256SUMS', 'checksums.txt', '39-checksums.txt'].map((n) => path.join(path.dirname(csvPath), n)).find((f) => fs.existsSync(f));
    if (!checksumFile) throw new Error(`No SHA256SUMS or checksums.txt next to ${csvPath}`);
    const expected = fs
        .readFileSync(checksumFile, 'utf-8')
        .split('\n')
        .map((line) => line.trim().split(/\s+/))
        .find(([, name]) => names.has(name));
    if (!expected) throw new Error(`No checksum for ${base} in ${path.basename(checksumFile)}`);
    if (expected[0] !== sha256) throw new Error(`SHA-256 mismatch for ${base}: file ${sha256}, expected ${expected[0]}`);
    // 2. Rows
    const lines = bytes.toString('utf-8').split('\n').filter((l) => l.length > 0);
    if (lines[0] !== CSV_HEADER) throw new Error(`Unexpected CSV header: ${lines[0]}`);
    const seen = new Set();
    const rows = lines.slice(1).map((line, index) => {
        const cols = line.split(',');
        if (cols.length !== 5) throw new Error(`Line ${index + 2}: expected 5 columns`);
        const [address, , amount, liquid, staked] = cols;
        if (getAddress(address) !== address) throw new Error(`Line ${index + 2}: address is not a valid checksummed address: ${address}`);
        for (const v of [amount, liquid, staked]) if (!/^\d+$/.test(v)) throw new Error(`Line ${index + 2}: not an integer amount: ${v}`);
        const amountWei = BigInt(amount);
        if (amountWei !== BigInt(liquid) + BigInt(staked)) throw new Error(`Line ${index + 2}: amount_wei is not liquid_wei + staked_net_wei`);
        if (amountWei < DUST) throw new Error(`Line ${index + 2}: amount below the dust threshold`);
        if (DENYLIST.has(address.toLowerCase())) throw new Error(`Line ${index + 2}: denylisted recipient ${address}`);
        if (seen.has(address.toLowerCase())) throw new Error(`Line ${index + 2}: duplicate recipient ${address}`);
        seen.add(address.toLowerCase());
        return { address, amountWei };
    });
    // 3. Totals of script 39
    const summaryPath = ['summary.json', '39-summary.json'].map((n) => path.join(path.dirname(csvPath), n)).find((f) => fs.existsSync(f));
    const total = rows.reduce((s, r) => s + r.amountWei, 0n);
    if (summaryPath && ['airdrop.csv', '39-airdrop.csv'].includes(base)) {
        const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf-8'));
        if (summary.recipients !== rows.length || summary.airdropTotalWei !== total.toString()) {
            throw new Error('CSV totals differ from 39-summary.json');
        }
    }
    return { rows, sha256, total };
}

async function withRetry(fn) {
    for (let attempt = 1; ; attempt++) {
        try {
            return await fn();
        } catch (error) {
            if (attempt >= 8) throw error;
            await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
        }
    }
}

// Every Transfer emitted by the token from the owner, between fromBlock and the head. Returns a map
// recipient (lower case) -> [{ value, txHash, blockNumber }] and the head block that was scanned.
async function scanPayments(provider, tokenAddress, owner, fromBlock) {
    const head = await withRetry(() => provider.getBlockNumber());
    const payments = new Map();
    const ownerTopic = zeroPadValue(owner, 32);
    let step = 5000;
    for (let start = fromBlock; start <= head; ) {
        const end = Math.min(start + step - 1, head);
        let logs;
        try {
            logs = await provider.getLogs({ address: tokenAddress, topics: [TRANSFER_TOPIC, ownerTopic], fromBlock: start, toBlock: end });
        } catch (error) {
            if (step <= 10) {
                throw new Error(`Reading the Transfer events failed even with 10 blocks per query (${error.shortMessage ?? error.message}). Use --logs-rpc <url>, e.g. --logs-rpc https://base-rpc.publicnode.com`);
            }
            step = Math.max(10, Math.floor(step / 2)); // the provider limits the block range of a query
            continue;
        }
        for (const log of logs) {
            const to = ('0x' + log.topics[2].slice(26)).toLowerCase();
            payments.set(to, [...(payments.get(to) ?? []), { value: BigInt(log.data), txHash: log.transactionHash, blockNumber: log.blockNumber }]);
        }
        start = end + 1;
    }
    return { payments, head };
}

function readLedger(progressFile) {
    if (!fs.existsSync(progressFile)) return [];
    return fs.readFileSync(progressFile, 'utf-8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
}

// Adds to the payments the ledger transactions that succeeded on chain but are missing from the events (lagging node).
// Stops if a ledger transaction cannot be found although its nonce is already used.
async function addLedgerEvidence(provider, payments, ledger, latestNonce) {
    for (const entry of ledger.filter((e) => e.type === 'sent')) {
        const key = entry.address.toLowerCase();
        if ((payments.get(key) ?? []).some((p) => p.txHash === entry.txHash)) continue;
        const receipt = await withRetry(() => provider.getTransactionReceipt(entry.txHash));
        if (receipt && receipt.status === 1) {
            payments.set(key, [...(payments.get(key) ?? []), { value: BigInt(entry.amountWei), txHash: entry.txHash, blockNumber: receipt.blockNumber }]);
        } else if (!receipt && entry.nonce < latestNonce) {
            throw new Error(`Ledger transaction ${entry.txHash} (nonce ${entry.nonce}) has no receipt although its nonce is used. Nothing was sent. Investigate first.`);
        }
    }
}

function classify(rows, payments) {
    const paid = [];
    const pending = [];
    const unexpected = [];
    for (const row of rows) {
        const list = payments.get(row.address.toLowerCase()) ?? [];
        if (list.length === 0) pending.push(row);
        else if (list.length === 1 && list[0].value === row.amountWei) paid.push({ ...row, txHash: list[0].txHash });
        else unexpected.push({ ...row, payments: list });
    }
    return { paid, pending, unexpected };
}

async function readState(provider, logsProvider, tokenAddress, owner, fromBlock, rows, progressFile, latestNonce) {
    const ledger = readLedger(progressFile);
    // Do not trust a node that is behind the last confirmation already recorded.
    const lastConfirmed = ledger.filter((e) => e.type === 'confirmed').reduce((m, e) => Math.max(m, e.blockNumber ?? 0), 0);
    let scan = await scanPayments(logsProvider, tokenAddress, owner, fromBlock);
    for (let attempt = 0; scan.head < lastConfirmed && attempt < 10; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        scan = await scanPayments(logsProvider, tokenAddress, owner, fromBlock);
    }
    if (scan.head < lastConfirmed) throw new Error(`The RPC node is behind (head ${scan.head} < last confirmed block ${lastConfirmed}). Retry later.`);
    await addLedgerEvidence(provider, scan.payments, ledger, latestNonce);
    const csvKeys = new Set(rows.map((r) => r.address.toLowerCase()));
    const outsideCsv = [...scan.payments.entries()].filter(([key]) => !csvKeys.has(key));
    return { ...classify(rows, scan.payments), outsideCsv, head: scan.head, ledger };
}

function printUnexpected(state) {
    for (const u of state.unexpected.slice(0, 20)) {
        console.error(`  UNEXPECTED ${u.address}: CSV amount ${u.amountWei} wei, payments from the owner: ${u.payments.map((p) => `${p.value} wei (tx ${p.txHash})`).join(', ')}`);
    }
}

async function main(argv) {
    const options = parseArgs(argv);
    const outDir = path.dirname(options.csv);
    const networkName = process.env.HARDHAT_NETWORK;
    if (!networkName) throw new Error('HARDHAT_NETWORK is required, e.g. HARDHAT_NETWORK=base_sepolia');

    const { rows, sha256, total } = loadCsv(options.csv);
    console.log(`CSV OK: ${rows.length} recipients, total ${fmt(total)} MOGA, SHA-256 ${sha256}`);

    const { ethers } = await hre.network.connect(networkName);
    const [signer] = await ethers.getSigners();
    const chainId = Number((await ethers.provider.getNetwork()).chainId);
    if (!ALLOWED_CHAINS[chainId]) throw new Error(`Chain id ${chainId} is not allowed. Allowed: ${Object.entries(ALLOWED_CHAINS).map(([id, n]) => `${id} (${n})`).join(', ')}`);
    console.log(`Network: ${networkName}, chain id ${chainId} (${ALLOWED_CHAINS[chainId]})`);
    console.log(`Mode: ${options.confirm ? 'SEND' : 'DRY RUN (nothing is sent)'}`);
    if (options.confirm && chainId === 8453 && !options.mainnet) throw new Error('Base mainnet: add --mainnet to confirm that you want to send real tokens');
    console.log(`Token address: ${options.token} (from ${options.tokenSource})`);
    const deploymentRecord = path.join(dir, '..', 'deployments', `${chainId}.json`);
    let fromBlock = 0;
    if (fs.existsSync(deploymentRecord)) {
        const deployed = JSON.parse(fs.readFileSync(deploymentRecord, 'utf-8'));
        if (getAddress(deployed.address) !== options.token) throw new Error(`The token address differs from deployments/${chainId}.json (${deployed.address}). Check MOGA_CONTRACT or --token.`);
        fromBlock = deployed.blockNumber;
        console.log(`Token address matches deployments/${chainId}.json (deployed in block ${fromBlock})`);
    } else if (chainId !== 31337) {
        throw new Error(`deployments/${chainId}.json is missing: it gives the deployment block from which payments are read.`);
    }

    // Token checks
    if ((await ethers.provider.getCode(options.token)) === '0x') throw new Error('No contract at the token address on this network');
    const token = new ethers.Contract(options.token, TOKEN_ABI, signer);
    const [name, symbol, decimals, supply, owner] = await Promise.all([token.name(), token.symbol(), token.decimals(), token.totalSupply(), token.owner()]);
    console.log(`Token: ${name} (${symbol}), ${decimals} decimals, total supply ${fmt(supply)}, owner ${owner}`);
    if (name !== 'MogaToken' || symbol !== 'Moga' || Number(decimals) !== 18) throw new Error('This is not the MogaToken contract');
    if (owner.toLowerCase() !== signer.address.toLowerCase()) throw new Error(`The signer ${signer.address} is not the token owner`);
    if (DENYLIST.has(options.token.toLowerCase())) throw new Error('The token address is on the denylist');

    // Mempool must be empty for the sender, otherwise nonces and the pending scan are unreliable
    const [latestNonce, pendingNonce] = await Promise.all([ethers.provider.getTransactionCount(signer.address, 'latest'), ethers.provider.getTransactionCount(signer.address, 'pending')]);
    if (latestNonce !== pendingNonce) throw new Error(`The signer has ${pendingNonce - latestNonce} transaction(s) waiting in the mempool. Wait for them, then re-run.`);

    // Payments already made, from the owner's Transfer events and the ledger (never from balances)
    const progressFile = path.join(outDir, `airdrop-progress-${chainId}.jsonl`);
    const record = (entry) => fs.appendFileSync(progressFile, JSON.stringify(entry) + '\n');
    if (fs.existsSync(progressFile)) {
        const header = JSON.parse(fs.readFileSync(progressFile, 'utf-8').split('\n')[0]);
        if (header.csvSha256 !== sha256 || header.token !== options.token) throw new Error(`${path.basename(progressFile)} belongs to another CSV or token. Move it away first.`);
    }
    const logsRpc = options.logsRpc ?? process.env.BASE_LOGS_RPC_URL ?? null;
    let logsProvider = ethers.provider;
    if (logsRpc) {
        logsProvider = new JsonRpcProvider(logsRpc, chainId, { staticNetwork: true });
        const logsChainId = Number(await logsProvider.send('eth_chainId', [])); // asks the endpoint itself
        if (logsChainId !== chainId) throw new Error(`The logs endpoint is on chain ${logsChainId}, not ${chainId}`);
        console.log(`Transfer events read from ${new URL(logsRpc).host}`);
    }
    console.log(`Reading the payments made by the owner since block ${fromBlock}...`);
    const state = await readState(ethers.provider, logsProvider, options.token, signer.address, fromBlock, rows, progressFile, latestNonce);
    console.log(`Already paid: ${state.paid.length} -- pending: ${state.pending.length} -- unexpected: ${state.unexpected.length} (events read up to block ${state.head})`);
    if (state.outsideCsv.length > 0) console.warn(`Note: the owner also sent tokens to ${state.outsideCsv.length} address(es) that are not in the CSV (not part of the airdrop).`);
    if (state.unexpected.length > 0) {
        printUnexpected(state);
        throw new Error('Some recipients received a payment different from the CSV amount, or more than one. Nothing was sent. Investigate first.');
    }
    // Ledger lines without a confirmation whose transaction did succeed (e.g. a confirmation timeout): record it
    const confirmedHashes = new Set(state.ledger.filter((e) => e.type === 'confirmed').map((e) => e.txHash));
    const paidHashes = new Set(state.paid.map((r) => r.txHash));
    const toReconcile = state.ledger.filter((e) => e.type === 'sent' && !confirmedHashes.has(e.txHash) && paidHashes.has(e.txHash));
    if (toReconcile.length > 0) {
        console.log(`${toReconcile.length} ledger transaction(s) succeeded on chain without a recorded confirmation${options.confirm ? ': recording them now.' : ' (recorded by the next run with --confirm).'}`);
        if (options.confirm) {
            for (const entry of toReconcile) {
                const receipt = await withRetry(() => ethers.provider.getTransactionReceipt(entry.txHash));
                record({ type: 'confirmed', txHash: entry.txHash, blockNumber: receipt.blockNumber, gasUsed: receipt.gasUsed.toString(), effectiveGasPrice: receipt.gasPrice.toString(), reconciled: true });
            }
        }
    }
    const todo = state.pending.slice(0, options.limit);
    const todoTotal = todo.reduce((s, r) => s + r.amountWei, 0n);
    const ownerBalance = await token.balanceOf(signer.address);
    console.log(`To send now: ${todo.length} transfers, ${fmt(todoTotal)} MOGA. Owner balance: ${fmt(ownerBalance)} MOGA`);
    if (ownerBalance < todoTotal) throw new Error('The owner does not hold enough MOGA (was mintTokens() called on this network?)');

    // Fees
    const tip = parseUnits(options.tipGwei, 'gwei');
    const cap = parseUnits(options.maxFeeGwei, 'gwei');
    const currentFees = async () => {
        const block = await withRetry(() => ethers.provider.getBlock('latest'));
        if (block.baseFeePerGas == null) throw new Error('This network does not report a base fee (EIP-1559 expected)');
        return { baseFee: block.baseFeePerGas, maxPriorityFeePerGas: tip, maxFeePerGas: block.baseFeePerGas * 2n + tip };
    };
    const fees = await currentFees();
    console.log(`Fees: base fee ${formatUnits(fees.baseFee, 'gwei')} gwei, max fee ${formatUnits(fees.maxFeePerGas, 'gwei')} gwei (cap ${options.maxFeeGwei} gwei)`);
    let gasLimit = 0n;
    if (todo.length > 0) {
        const estimate = await token.transfer.estimateGas(todo[0].address, todo[0].amountWei);
        gasLimit = (estimate * 125n) / 100n;
        const cost = BigInt(todo.length) * estimate * (fees.baseFee + tip);
        const balance = await ethers.provider.getBalance(signer.address);
        console.log(`Gas per transfer: about ${estimate} (limit ${gasLimit}). Estimated fee for ${todo.length} transfers: ${formatEther(cost)} ETH, signer balance ${formatEther(balance)} ETH`);
        console.log('The estimate excludes the L1 data fee that Base adds to every transaction: keep a margin.');
    }
    if (fees.maxFeePerGas > cap) console.warn(`WARNING: the max fee is above the cap. ${options.confirm ? 'Nothing will be sent.' : 'A real run would stop.'}`);

    // Sending
    let failed = false;
    if (options.confirm && todo.length > 0) {
        if (fees.maxFeePerGas > cap) throw new Error('Fees are above the cap. Retry later or raise --max-fee-gwei.');
        if (!fs.existsSync(progressFile)) record({ type: 'header', chainId, token: options.token, csvSha256: sha256, createdAt: new Date().toISOString() });
        let nonce = latestNonce;
        let sentCount = 0;
        for (let i = 0; i < todo.length && !failed; i += options.batch) {
            const batchFees = await currentFees();
            if (batchFees.maxFeePerGas > cap) {
                console.error(`Fees rose above the cap (${formatUnits(batchFees.maxFeePerGas, 'gwei')} gwei). Stopping. Re-run later: the script resumes where it stopped.`);
                failed = true;
                break;
            }
            const sent = [];
            for (const row of todo.slice(i, i + options.batch)) {
                try {
                    const tx = await token.transfer(row.address, row.amountWei, { nonce, gasLimit, type: 2, maxFeePerGas: batchFees.maxFeePerGas, maxPriorityFeePerGas: batchFees.maxPriorityFeePerGas });
                    record({ type: 'sent', address: row.address, amountWei: row.amountWei.toString(), txHash: tx.hash, nonce });
                    sent.push({ row, tx, nonce });
                    nonce++;
                } catch (error) {
                    console.error(`Sending to ${row.address} failed: ${error.shortMessage ?? error.message}`);
                    failed = true;
                    break;
                }
            }
            const results = await Promise.allSettled(sent.map((s) => s.tx.wait(1, 180_000)));
            for (let k = 0; k < results.length; k++) {
                const result = results[k];
                const { row, tx } = sent[k];
                let receipt = result.status === 'fulfilled' ? result.value : null;
                if (!receipt) {
                    // Timeout or RPC error: the transaction may still be mined. Ask for its receipt for up to 5 more minutes.
                    console.warn(`No confirmation yet for ${row.address} (tx ${tx.hash}). Checking its receipt...`);
                    receipt = await ethers.provider.waitForTransaction(tx.hash, 1, 300_000).catch(() => null);
                }
                if (receipt && receipt.status === 1) {
                    record({ type: 'confirmed', txHash: tx.hash, blockNumber: receipt.blockNumber, gasUsed: receipt.gasUsed.toString(), effectiveGasPrice: receipt.gasPrice.toString() });
                    sentCount++;
                } else if (receipt) {
                    record({ type: 'failed', txHash: tx.hash, blockNumber: receipt.blockNumber });
                    console.error(`Transfer to ${row.address} (tx ${tx.hash}) reverted in block ${receipt.blockNumber}.`);
                    failed = true;
                } else {
                    record({ type: 'unknown', txHash: tx.hash });
                    console.error(`Transfer to ${row.address} (tx ${tx.hash}): still no receipt. Stopping. A re-run checks it again before sending anything.`);
                    failed = true;
                }
            }
            console.log(`  confirmed ${sentCount}/${todo.length}`);
        }
    }

    // Final state of every recipient (also the verification step of a dry run after completion)
    console.log('Verifying every recipient on chain (payments made by the owner)...');
    const [finalLatestNonce] = [await ethers.provider.getTransactionCount(signer.address, 'latest')];
    const finalState = await readState(ethers.provider, logsProvider, options.token, signer.address, fromBlock, rows, progressFile, finalLatestNonce);
    const report = {
        chainId,
        network: networkName,
        token: options.token,
        csvSha256: sha256,
        recipients: rows.length,
        paid: finalState.paid.length,
        pending: finalState.pending.length,
        eventsReadUpToBlock: finalState.head,
        unexpected: finalState.unexpected.map((u) => ({ address: u.address, expectedWei: u.amountWei.toString(), payments: u.payments.map((p) => ({ valueWei: p.value.toString(), txHash: p.txHash, blockNumber: p.blockNumber })) })),
        paymentsOutsideCsv: finalState.outsideCsv.map(([address, list]) => ({ address, payments: list.map((p) => ({ valueWei: p.value.toString(), txHash: p.txHash })) })),
        paidTotalWei: finalState.paid.reduce((s, r) => s + r.amountWei, 0n).toString(),
        ownerBalanceWei: (await token.balanceOf(signer.address)).toString(),
        totalSupplyWei: (await token.totalSupply()).toString(),
        generatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(outDir, `airdrop-report-${chainId}.json`), JSON.stringify(report, null, 2));
    console.log(`Report: paid ${report.paid}/${report.recipients}, pending ${report.pending}, unexpected ${report.unexpected.length}, owner balance ${fmt(BigInt(report.ownerBalanceWei))}`);
    if (finalState.unexpected.length > 0) printUnexpected(finalState);
    if (failed || finalState.unexpected.length > 0) return 1;
    if (finalState.pending.length === 0) console.log('The airdrop is complete: every recipient received exactly its amount, once.');
    return 0;
}

main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
        console.error(error.message ?? error);
        process.exit(1);
    });
