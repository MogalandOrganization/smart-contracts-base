# MOGA migration to Base: snapshot summary

This page explains the files next to it: `airdrop.csv` (who received what), `excluded.csv` (what was not part of the transfer, and why) and `airdrop-transactions-8453.csv` (the transfers on Base). Everything comes from public EDU Chain and Base data, so you can check it yourself.

## In short

- EDU Chain stops on 23 December 2026. MOGA continues on Base.
- We read every MOGA balance on EDU Chain at **block 76,397,828**. MOGA staked in Mogaland counted too.
- On **17 December 2026**, we sent the same amount of new MOGA to **the same wallet address on Base**. Nobody had to claim, bridge or pay anything.
- **2,082 wallets** received **2,126,241.86 MOGA** in total, each in exactly one transfer of exactly its amount.
- Amounts below 0.001 MOGA were not transferred (36 wallets, 0.001514688580993664 MOGA in total).

## The snapshot

| | |
| - | - |
| Network | EDU Chain (chain id 41923) |
| MOGA token | [`0x3AAd0Edc9c27A9CcEacDe3072bc8B11c2E4996Af`](https://explorer.educhain.xyz/address/0x3AAd0Edc9c27A9CcEacDe3072bc8B11c2E4996Af) |
| Snapshot block | 76,397,828 |
| Block time | 2026-12-11 20:00:18 UTC (the first block after 20:00:00 UTC on 11 December, the announced snapshot time) |
| Last MOGA transfer on EDU Chain | block 76,390,290 (nothing moved after it, up to and including the snapshot block) |
| Total supply at the snapshot | 999,999,951.334127019601989066 MOGA |
| Burned on EDU Chain since the start | 48.665872980398010934 MOGA |
| Staking contract | [`0x1e0fCa986bd8de53D957064e112019d7AeA44C32`](https://explorer.educhain.xyz/address/0x1e0fCa986bd8de53D957064e112019d7AeA44C32), paused since 27 November 2026 at 16:21 UTC ([transaction](https://explorer.educhain.xyz/tx/0xc82f8f897dc91db52f1c454e3fbd31b79a965ada2b71b6220cef8400a84bd38b)) |

## MOGA on Base

| | |
| - | - |
| Network | Base (chain id 8453) |
| MOGA token | [`0xF6393a4323484AEd0354F514c813D437B17dbc59`](https://basescan.org/token/0xF6393a4323484AEd0354F514c813D437B17dbc59) |
| Supply | 1,000,000,000 MOGA, the original supply, created at once to the project wallet in block 71,758,423 ([transaction](https://basescan.org/tx/0xfde375f859154898772361d04ff4f3e24783a8c3a170897be84d5cc7b50caffb)). It equals the cap: no more MOGA can be created. |
| Transfers | 2,082, from the project wallet, between blocks 71,768,964 and 71,786,418 (17 December 2026). One line per wallet in `airdrop-transactions-8453.csv`, with a Basescan link. |

The amount to burn on Base, to match what was burned on EDU Chain, will be announced later.

## How your amount is computed

**amount = MOGA in your wallet at the snapshot block + MOGA you had staked in Mogaland.**

- A staked amount counts as what you would receive when unstaking: your tokens, plus the rewards you earned, minus the 1% fee on the rewards. All lock-up periods had already ended, so each stake has its final value. Staked MOGA arrived as regular MOGA. There is nothing to unstake on Base.
- Unstaking before the snapshot would have given the same amount.

| Staked MOGA, fixed terms | MOGA |
| - | - |
| Tokens staked | 633,105.00 |
| Rewards earned | 18,463.33 |
| Fee on rewards (1%) | -184.63 |
| **Credited** | **651,383.70** |

2,462 stakes held by 2,008 wallets were still staked at the snapshot. There were no flexible-term stakers.

Of the 2,126,241.86 MOGA credited, 1,474,858.17 come from wallet balances and 651,383.70 from staking.

## Who received how much

| Amount per wallet (MOGA) | Wallets | Total MOGA |
| - | - | - |
| 100,000 MOGA or more | 2 | 1,213,182.45 |
| 10,000 to 99,999.99 | 7 | 281,656.16 |
| 1,000 to 9,999.99 | 166 | 429,294.21 |
| 100 to 999.99 | 444 | 103,371.80 |
| 10 to 99.99 | 1,426 | 98,692.81 |
| 0.001 to 9.99 | 37 | 44.44 |

## Check your own amount

1. Open `airdrop.csv` and search for your wallet address. The columns are `address, amount_moga, amount_wei, liquid_wei, staked_net_wei`. `amount_wei` is exact (18 decimals).
2. Open `airdrop-transactions-8453.csv`, find the same address and follow its Basescan link: it shows the transfer you received on Base.
3. Until EDU Chain stops on 23 December 2026, you can also check your EDU Chain balance at the snapshot block, with [Foundry](https://getfoundry.sh):

```
cast call 0x3AAd0Edc9c27A9CcEacDe3072bc8B11c2E4996Af "balanceOf(address)(uint256)" <YOUR_ADDRESS> --block 76397828 --rpc-url https://rpc.educhain.xyz
```

   The result is in wei and matches `liquid_wei`. The balance shown on the [explorer](https://explorer.educhain.xyz/address/0x3AAd0Edc9c27A9CcEacDe3072bc8B11c2E4996Af) is the same as long as you did not move tokens after the snapshot.
4. Your address is not in the list? Look it up in `excluded.csv`, then contact us with the feedback form on https://academy.mogaland.io/.

## Not part of the transfer

These addresses hold MOGA but are not ordinary wallets, or are below the minimum. They are listed one by one in `excluded.csv`.

| Category | Addresses | MOGA |
| - | - | - |
| Project (owner) wallet | 1 | 965,200,305.67 |
| Held by the project for now | 2 | 31,400,497.47 |
| Staking reward reserve | 1 | 972,036.80 |
| SailFish liquidity pools | 2 | 300,869.54 |
| Dust (below 0.001 MOGA) | 36 | 0.001514688580993664 |

- **Project wallet and staking reserve**: tokens that belong to the project. They stay with the project on Base.
- **SailFish pools**: tokens still inside SailFish liquidity pools at the snapshot were not credited, and nothing was sent to SailFish contracts.
- **Held by the project for now**: a multisig wallet (a Safe, which does not exist at the same address on Base) and a launch contract. Their tokens stay in the project wallet. The multisig's tokens are handed over once its owner provides a Base address.
- Together, the two CSV files account for the whole supply, to the last wei: 2126241.86109177284297498 (`airdrop.csv`) + 997873709.473035246759014086 (`excluded.csv`) = 999999951.334127019601989066 MOGA.
- Amounts in the tables are rounded to 2 decimals. The CSV files hold the exact values.

## Verify the files

```
shasum -a 256 -c SHA256SUMS
```

| File | SHA-256 |
| - | - |
| `airdrop.csv` | `2ad3dc51592f71c0b4631b87a56dcae7a345988c7bf2ab8174cea33a19e99d20` |
| `excluded.csv` | `b91968a8258058091c09d4f1b3bbae03c7c74495e3ae258a6e4945d76bcb6e08` |
| `airdrop-transactions-8453.csv` | `68d4094fa4b44042f15d2e5242a8d591c90755dff4fd3882a89a5a4e2b35c226` |

## What happened next

- **17 December 2026**: the 2,082 transfers on Base, as plain MOGA transfers from the project wallet. The MOGA contract on Base is [`0xF6393a4323484AEd0354F514c813D437B17dbc59`](https://basescan.org/token/0xF6393a4323484AEd0354F514c813D437B17dbc59), with its source code verified.
- Something looks wrong, or a transfer is missing? Contact us with the **feedback form** on https://academy.mogaland.io/, with your wallet address.

**Stay safe.** We never ask for your seed phrase or private key, we never ask you to send tokens or to connect your wallet to an unknown website, and we never write first. Official channels only.

_Generated from the data of EDU Chain block 76,397,828, updated on 2026-12-17 after the transfers on Base._
