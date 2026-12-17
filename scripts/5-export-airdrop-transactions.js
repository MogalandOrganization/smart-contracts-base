// cSpell:ignore moga airdrop basescan sepolia jsonl
// LOCAL ONLY: no network access, no private key, no .env.
// Turns the airdrop ledger of script 40 into the public list of transactions: one line per recipient of airdrop.csv,
// with the hash of the transfer. It stops with an error if a recipient has no transaction, or more than one.
//
// Input : docs/snapshot/airdrop.csv and docs/snapshot/airdrop-progress-<chainId>.jsonl
// Output: docs/snapshot/airdrop-transactions-<chainId>.csv
//         columns: address,amount_wei,amount_moga,tx_hash,block_number,status,explorer_url
//         status is "confirmed", or "sent" when the ledger has the hash but no confirmation line (for example after a crash)
//
// Usage : node scripts/5-export-airdrop-transactions.js --chain-id 8453 [--csv docs/snapshot/airdrop.csv]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatUnits } from 'ethers';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXPLORERS = { 8453: 'https://basescan.org/tx/', 84532: 'https://sepolia.basescan.org/tx/' };

function main(argv) {
    let chainId = null;
    let csvPath = path.join(root, 'docs', 'snapshot', 'airdrop.csv');
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--chain-id' && argv[i + 1]) chainId = Number(argv[++i]);
        else if (argv[i] === '--csv' && argv[i + 1]) csvPath = path.resolve(argv[++i]);
        else throw new Error(`Unknown argument: ${argv[i]}. Accepted: --chain-id <id>, --csv <path>`);
    }
    if (!Number.isInteger(chainId)) throw new Error('--chain-id is required, e.g. --chain-id 8453');
    const dir = path.dirname(csvPath);
    const ledgerPath = path.join(dir, `airdrop-progress-${chainId}.jsonl`);
    if (!fs.existsSync(ledgerPath)) throw new Error(`No ledger for chain ${chainId}: ${ledgerPath}`);

    const rows = fs.readFileSync(csvPath, 'utf-8').split('\n').filter((l) => l).slice(1).map((line) => {
        const [address, , amountWei] = line.split(',');
        return { address, amountWei };
    });

    // Ledger: header, then one "sent" line per transaction, followed later by "confirmed" or "failed"
    const sent = new Map(); // address (lower case) -> [{ txHash, amountWei }]
    const confirmed = new Map(); // txHash -> blockNumber
    const failed = new Set();
    for (const line of fs.readFileSync(ledgerPath, 'utf-8').split('\n').filter((l) => l)) {
        const entry = JSON.parse(line);
        if (entry.type === 'sent') {
            const key = entry.address.toLowerCase();
            sent.set(key, [...(sent.get(key) ?? []), { txHash: entry.txHash, amountWei: entry.amountWei }]);
        } else if (entry.type === 'confirmed') confirmed.set(entry.txHash, entry.blockNumber);
        else if (entry.type === 'failed') failed.add(entry.txHash);
    }

    const problems = [];
    const out = ['address,amount_wei,amount_moga,tx_hash,block_number,status,explorer_url'];
    let confirmedCount = 0;
    let sentCount = 0;
    for (const row of rows) {
        const candidates = (sent.get(row.address.toLowerCase()) ?? []).filter((t) => t.amountWei === row.amountWei && (confirmed.has(t.txHash) || !failed.has(t.txHash)));
        if (candidates.length === 0) {
            problems.push(`${row.address}: no transaction in the ledger`);
            continue;
        }
        if (candidates.length > 1) {
            problems.push(`${row.address}: ${candidates.length} transactions in the ledger (${candidates.map((c) => c.txHash).join(', ')})`);
            continue;
        }
        const { txHash } = candidates[0];
        const isConfirmed = confirmed.has(txHash);
        if (isConfirmed) confirmedCount++;
        else sentCount++;
        out.push([row.address, row.amountWei, formatUnits(row.amountWei, 18), txHash, isConfirmed ? confirmed.get(txHash) : '', isConfirmed ? 'confirmed' : 'sent', EXPLORERS[chainId] ? EXPLORERS[chainId] + txHash : ''].join(','));
    }

    const outPath = path.join(dir, `airdrop-transactions-${chainId}.csv`);
    if (problems.length === 0) fs.writeFileSync(outPath, out.join('\n') + '\n');
    console.log(`Recipients in airdrop.csv: ${rows.length}. Confirmed in the ledger: ${confirmedCount}. Sent, confirmation not in the ledger: ${sentCount}. Problems: ${problems.length}.`);
    if (problems.length > 0) {
        for (const p of problems.slice(0, 20)) console.error('  ' + p);
        console.error('Nothing was written. Fix the ledger (see airdrop-report) and run again.');
        return 1;
    }
    console.log(`Written: ${path.relative(root, outPath)}`);
    return 0;
}

try {
    process.exit(main(process.argv.slice(2)));
} catch (error) {
    console.error(error.message ?? error);
    process.exit(1);
}
