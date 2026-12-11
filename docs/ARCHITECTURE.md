# Architecture and Verification

## Flow

```
Yield + x402 revenue --> USDC treasury --> Pre-flight (Chainlink 24/5, ERC-8056, UniV3 spread)
                                                |
                                  PASS (spread <= 3.0%) --> Uniswap V3 swap --> B20 basket
                                  FAIL --> abort, log reason
```

## Contracts (Base Mainnet, 8453)

| Item | Address |
|---|---|
| Agent wallet (bunnbase.base.eth) | `0xcDd5CB6ab2b9c5f3D2Bae896CE516b65010C1f4E` |
| USDC | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |
| Uniswap V3 QuoterV2 | `0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a` |
| Uniswap V3 SwapRouter02 | `0x2626664c2603336E57B271c5C0b26F421741e481` |
| B20 token factory | `0x4bA3E29E254F25E94E61C4c9d67b37027331534D` |
| B20 supply manager | `0xD1Ca4dAcdf3231011D175351f1f02D15C7c5664C` |
| B20 oracle registry | `0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD` |

B20 token and Chainlink feed addresses per ticker are defined in `modules/tokenized-stocks.js` (`KNOWN_CONTRACTS`, `CHAINLINK_FEEDS`).

## How to verify the claims

1. Open the wallet on BaseScan and check the three buy transactions listed in the README.
2. Paste a tx hash into https://builder-code-checker.vercel.app/ to confirm the ERC-8021 suffix `0x62635f68717433647633370b0080218021802180218021802180218021` (`bc_hqt3dv37`).
3. Call `GET https://bunnvault.xyz/api/stocks/live-console` and compare balances with BaseScan.
4. Call `GET https://bunnvault.xyz/.well-known/x402-routes` for the machine-readable paid routes.

## Provider-weighted hedge

`POST /api/stocks/compute-hedge` takes `{ provider, monthlyCostUsd }` and returns an allocation (65% B20 equities, 35% liquid USDC reserve in Morpho) with live pre-flight data per leg. Weights by provider, as implemented in `computeHedgePlan`:

| Provider | Weights |
|---|---|
| Gemini / Google / GCP | GOOGLc 30%, NVDAc 25%, AAPLc 10% |
| OpenAI / Azure | MSFTc 30%, NVDAc 25%, METAc 10% |
| Anthropic / Claude / AWS | NVDAc 30%, AMZNc 25%, GOOGLc 10% |
| Llama / Meta / Groq | NVDAc 30%, METAc 25%, GOOGLc 10% |
| Default | NVDAc 35%, GOOGLc 20%, MSFTc 10% |
