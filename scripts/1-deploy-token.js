// cSpell:ignore moga sepolia gwei blockscout etherscan
// Publishes the MogaToken contract and nothing else. The staking and vesting contracts are published later, when needed.
//
// Same job as the token part of the former 1-deploy.js, plus:
//   - dry run by default: nothing is published without --confirm (it shows the deployer, the balance and the cost)
//   - only Base (8453), Base Sepolia (84532) and a local node (31337) are accepted; Base mainnet also needs --mainnet
//   - the deployer must be the owner address configured in PUBLIC_KEY (the owner receives the supply with 2-mint-token.js)
//   - explicit EIP-1559 fees with a cap (--max-fee-gwei, default 0.1)
//   - a record of the deployment is written to deployments/<chainId>.json
//
// Usage (the network comes from HARDHAT_NETWORK, see .env.example):
//   HARDHAT_NETWORK=base_sepolia node scripts/1-deploy-token.js              # dry run
//   HARDHAT_NETWORK=base_sepolia node scripts/1-deploy-token.js --confirm    # publishes
//   HARDHAT_NETWORK=base_mainnet node scripts/1-deploy-token.js --confirm --mainnet
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatEther, formatUnits, getAddress, parseUnits } from 'ethers';
import hre from 'hardhat';
import dotenv from 'dotenv';
dotenv.config({ quiet: true });

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWED_CHAINS = { 8453: 'Base mainnet', 84532: 'Base Sepolia', 31337: 'local Hardhat node' };
// Cap in whole tokens: the contract multiplies it by 10 ** decimals(). 1,000,000,000 MOGA, like on EDU Chain.
const CAP = 1000000000;

async function main(argv) {
    // Arguments
    const options = { confirm: false, mainnet: false, maxFeeGwei: '0.1' };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--confirm') options.confirm = true;
        else if (argv[i] === '--mainnet') options.mainnet = true;
        else if (argv[i] === '--max-fee-gwei' && argv[i + 1]) options.maxFeeGwei = argv[++i];
        else throw new Error(`Unknown argument: ${argv[i]}. Accepted: --confirm, --mainnet, --max-fee-gwei <x>`);
    }
    const networkName = process.env.HARDHAT_NETWORK;
    if (!networkName) throw new Error('HARDHAT_NETWORK is required, e.g. HARDHAT_NETWORK=base_sepolia');
    if (!process.env.PUBLIC_KEY) throw new Error('PUBLIC_KEY (the owner address) is required in .env');
    const owner = getAddress(process.env.PUBLIC_KEY);

    // Network and deployer
    const { ethers } = await hre.network.connect(networkName);
    const [deployer] = await ethers.getSigners();
    const chainId = Number((await ethers.provider.getNetwork()).chainId);
    if (!ALLOWED_CHAINS[chainId]) throw new Error(`Chain id ${chainId} is not allowed. Allowed: ${Object.entries(ALLOWED_CHAINS).map(([id, n]) => `${id} (${n})`).join(', ')}`);
    console.log(`Network: ${networkName}, chain id ${chainId} (${ALLOWED_CHAINS[chainId]})`);
    console.log(`Mode: ${options.confirm ? 'PUBLISH' : 'DRY RUN (nothing is published)'}`);
    console.log('Deployer:', deployer.address);
    console.log('Owner (PUBLIC_KEY):', owner);
    if (deployer.address !== owner) throw new Error('The deployer is not the PUBLIC_KEY address. The owner of the token must be the wallet that holds the supply.');
    if (options.confirm && chainId === 8453 && !options.mainnet) throw new Error('Base mainnet: add --mainnet to confirm that you want to publish for real');

    // Existing deployment on this chain?
    const recordFile = path.join(root, 'deployments', `${chainId}.json`);
    if (fs.existsSync(recordFile)) {
        const previous = JSON.parse(fs.readFileSync(recordFile, 'utf-8'));
        throw new Error(`A deployment is already recorded for chain ${chainId}: ${previous.address}. Move deployments/${chainId}.json away to publish again.`);
    }

    // Cost
    const Token = await ethers.getContractFactory('MogaToken');
    const deployTx = await Token.getDeployTransaction(owner, CAP);
    const gas = await ethers.provider.estimateGas({ from: deployer.address, data: deployTx.data });
    const block = await ethers.provider.getBlock('latest');
    if (block.baseFeePerGas == null) throw new Error('This network does not report a base fee (EIP-1559 expected)');
    const tip = parseUnits('0.001', 'gwei');
    const maxFeePerGas = block.baseFeePerGas * 2n + tip;
    const cap = parseUnits(options.maxFeeGwei, 'gwei');
    const balance = await ethers.provider.getBalance(deployer.address);
    console.log(`Estimated gas: ${gas}. Base fee: ${formatUnits(block.baseFeePerGas, 'gwei')} gwei (max fee ${formatUnits(maxFeePerGas, 'gwei')}, cap ${options.maxFeeGwei})`);
    console.log(`Estimated cost: ${formatEther(gas * (block.baseFeePerGas + tip))} ETH (L1 data fee not included). Deployer balance: ${formatEther(balance)} ETH`);
    if (maxFeePerGas > cap) throw new Error('The max fee is above the cap. Retry later or raise --max-fee-gwei.');
    if (balance < gas * maxFeePerGas) throw new Error('The deployer balance does not cover the maximum fee.');
    if (!options.confirm) {
        console.log('Dry run: nothing was published. Re-run with --confirm to publish the MogaToken contract.');
        return 0;
    }

    // Publication
    const token = await Token.deploy(owner, CAP, { maxFeePerGas, maxPriorityFeePerGas: tip });
    const receipt = await token.deploymentTransaction().wait(1);
    await token.waitForDeployment();
    const address = await token.getAddress();
    console.log('MogaToken deployed:', address);
    console.log('Transaction:', receipt.hash, 'block', receipt.blockNumber);

    // Checks on the published contract
    const [name, symbol, decimals, contractOwner, supply] = await Promise.all([token.name(), token.symbol(), token.decimals(), token.owner(), token.totalSupply()]);
    console.log(`On chain: ${name} (${symbol}), ${decimals} decimals, owner ${contractOwner}, total supply ${supply} (the supply is created by 2-mint-token.js)`);
    if (contractOwner !== owner) throw new Error('The owner read from the contract is not the expected one. Do not go on.');

    // Record
    fs.mkdirSync(path.dirname(recordFile), { recursive: true });
    fs.writeFileSync(
        recordFile,
        JSON.stringify(
            { chainId, network: networkName, contract: 'MogaToken', address, owner, capWholeTokens: CAP, constructorArguments: [owner, CAP], transactionHash: receipt.hash, blockNumber: receipt.blockNumber, deployedAt: new Date().toISOString() },
            null,
            2,
        ) + '\n',
    );
    console.log(`Record written: deployments/${chainId}.json`);
    console.log('\nNext steps:');
    console.log(`  1. Put MOGA_CONTRACT=${address} in .env, then run: node scripts/2-mint-token.js`);
    console.log(`  2. Verify the source code (Basescan's API needs a paid plan, Blockscout is free):`);
    console.log(`       npx hardhat verify blockscout --network ${networkName} ${address} ${owner} ${CAP}`);
    return 0;
}

main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
        console.error(error.message ?? error);
        process.exit(1);
    });
