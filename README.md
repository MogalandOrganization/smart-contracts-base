<!-- cSpell:ignore opencampus moga mogaland basescan blockscout -->
# MOGA on Base

MOGA is the token of [Mogaland](https://academy.mogaland.io/). Since 17 December 2026 it lives on **Base**, because EDU Chain stops on 23 December 2026.

| | |
| - | - |
| Network | Base (chain id 8453) |
| Contract | [`0xF6393a4323484AEd0354F514c813D437B17dbc59`](https://basescan.org/token/0xF6393a4323484AEd0354F514c813D437B17dbc59) (source verified on [Basescan](https://basescan.org/address/0xF6393a4323484AEd0354F514c813D437B17dbc59#code) and [Blockscout](https://base.blockscout.com/address/0xF6393a4323484AEd0354F514c813D437B17dbc59?tab=contract)) |
| Name / symbol | MogaToken / Moga |
| Standard | ERC20 |
| Decimals | 18 (1 MOGA = 1,000,000,000,000,000,000 in the contract) |
| Total supply | 1,000,000,000 MOGA. The full supply was created at once and equals the cap: no more MOGA can ever be created. |

**Only use the address above.** We never ask for your seed phrase or private key, and we never ask you to send tokens or to connect your wallet to an unknown website.

## Add MOGA to your wallet

In your wallet (MetaMask or another), select the **Base** network, choose "Import tokens" and paste the contract address `0xF6393a4323484AEd0354F514c813D437B17dbc59`. The symbol (Moga) and the decimals (18) fill in automatically.

## The move from EDU Chain to Base

Open Campus stops EDU Chain on 23 December 2026 ([our announcement](/docs/announcement.md)). MOGA moved to Base as follows:

1. **Snapshot.** Every MOGA balance on EDU Chain was recorded at block 76,397,828 (11 December 2026, 20:00 UTC). MOGA staked in Mogaland counted too, at the amount you would have received when unstaking: your tokens plus the rewards earned, minus the 1% fee on the rewards.
2. **Transfer.** On 17 December 2026, **2,082 wallets** received **2,126,241.86 MOGA** in total on Base, at the same address they used on EDU Chain. Staked MOGA arrived as regular MOGA. Nobody had to claim, bridge or pay anything.

Everything is published in [`docs/snapshot/`](/docs/snapshot/):

| File | Content |
| - | - |
| [`summary.md`](/docs/snapshot/summary.md) | How the amounts were computed, and how to check yours |
| [`airdrop.csv`](/docs/snapshot/airdrop.csv) | Every wallet and its amount |
| [`excluded.csv`](/docs/snapshot/excluded.csv) | What was not part of the transfer, and why |
| [`airdrop-transactions-8453.csv`](/docs/snapshot/airdrop-transactions-8453.csv) | The Base transaction of every transfer, with a Basescan link |
| [`SHA256SUMS`](/docs/snapshot/SHA256SUMS) | Checksums of the snapshot files (`shasum -a 256 -c SHA256SUMS`) |

Each of the 2,082 wallets received exactly one transfer of exactly its amount. This can be checked on chain from the Transfer events of the token.

The contracts, scripts and data of the EDU Chain period, including how the snapshot was built, are in the original repository: https://github.com/MogalandOrganization/smart-contracts.

## What comes next

- The staking and vesting contracts are not published on Base yet. They will be, later.
- No liquidity pool is planned before Q2 2027.

## Contact

Questions or a missing transfer? Use the feedback form on https://academy.mogaland.io/.

## For developers

```shell
npm ci
npm run compile
npm test          # runs on Hardhat's simulated network, no key needed
```

Copy `.env.example` to `.env` to run the scripts in [`scripts/`](/scripts/), in this order: `1-deploy-token.js`, `2-mint-token.js`, `4-airdrop-from-csv.js`, `5-export-airdrop-transactions.js` (`3-transfer-tokens.js` sends a single transfer). `1-deploy-token.js` and `4-airdrop-from-csv.js` are dry runs unless `--confirm` is given, and Base mainnet also needs `--mainnet`. `2-mint-token.js` and `3-transfer-tokens.js` send their transaction right away. Deployment records are in [`deployments/`](/deployments/).

## License

[MIT](/LICENSE)
