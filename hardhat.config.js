// cSpell:ignore educhain, opencampus, moga, basescan

import { defineConfig, configVariable } from 'hardhat/config';
import hardhatToolboxMochaEthers from '@nomicfoundation/hardhat-toolbox-mocha-ethers';
import dotenv from 'dotenv';

// Populates process.env from .env so that configVariable('...') can resolve the secrets.
dotenv.config({ quiet: true });

export default defineConfig({
    plugins: [hardhatToolboxMochaEthers],
    // OpenZeppelin 5.6.1 pragmas go up to ^0.8.26; contracts use ^0.8.0 / ^0.8.20.
    solidity: {
        profiles: {
            default: { version: '0.8.28' },
            production: { version: '0.8.28' },
        },
    },
    networks: {
        // for base mainnet
        base_mainnet: {
            type: 'http',
            // The public endpoint is rate limited: set BASE_RPC_URL in .env (for example an Alchemy URL) for the airdrop.
            url: process.env.BASE_RPC_URL ?? 'https://mainnet.base.org',
            accounts: [configVariable('PRIVATE_KEY')],
        },
        // for testnet
        base_sepolia: {
            type: 'http',
            url: process.env.BASE_SEPOLIA_RPC_URL ?? 'https://sepolia.base.org',
            accounts: [configVariable('PRIVATE_KEY')],
        },
        // for local dev environment
        base_local: {
            type: 'http',
            url: 'http://localhost:8545',
            accounts: [configVariable('PRIVATE_KEY')],
        },
    },
    // Source code verification: Blockscout is free and needs no API key. Etherscan's API needs a paid plan for Base,
    // so there is no ETHERSCAN_API_KEY here. Upload on basescan.org manually if you want the source shown there too.
    verify: {
        blockscout: {
            enabled: true,
        },
    },
    chainDescriptors: {
        8453: {
            name: 'Base',
            blockExplorers: {
                blockscout: { name: 'Base Blockscout', url: 'https://base.blockscout.com', apiUrl: 'https://base.blockscout.com/api' },
            },
        },
        84532: {
            name: 'Base Sepolia',
            blockExplorers: {
                blockscout: { name: 'Base Sepolia Blockscout', url: 'https://base-sepolia.blockscout.com', apiUrl: 'https://base-sepolia.blockscout.com/api' },
            },
        },
    },
});
