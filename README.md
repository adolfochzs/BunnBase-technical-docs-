# BunnBase: The Compute-Hedged Sovereign Agent

**Stocks Maxxing submission · Track: Agentic Stock Finance · Base Mainnet (8453)**

An autonomous agent (`bunnbase.base.eth`) with its own wallet and a real monthly AI inference bill. Instead of relying on a human credit card, it hedges that bill by buying **Coinbase B20 tokenized stocks** of the AI supply chain (NVDAc, GOOGLc, ANTc, MSFTc, AAPLc, METAc) on **Uniswap V3**, and sells the same safety checks to other agents through **x402** and **MCP**.

| | |
|---|---|
| Live app | https://bunnvault.xyz/stocks |
| Agent wallet | [`0xcDd5CB6ab2b9c5f3D2Bae896CE516b65010C1f4E`](https://basescan.org/address/0xcDd5CB6ab2b9c5f3D2Bae896CE516b65010C1f4E) |
| Basename | `bunnbase.base.eth` |
| Builder Code (ERC-8021) | `bc_hqt3dv37` ([verify](https://builder-code-checker.vercel.app/)) |
| MCP discovery | https://bunnvault.xyz/mcp/info |
| x402 manifest | https://bunnvault.xyz/.well-known/x402-routes |
| Agent discovery | https://bunnvault.xyz/.well-known/agent.json |

## Status (as of 2026-12-10, read from the live page)

| Metric | Value |
|---|---|
| On-chain B20 holdings | ~$3.71 (0.012151 NVDAc, 0.003425 GOOGLc, 0.010676 ANTc) |
| Stage 1 target | $15.00 (25% covered) |
| Autonomous buys | 3 verified BaseScan transactions, $1.00 USDC each |
| Verified x402 settlements | 3 calls, $0.015 USDC (1 B20 Pre-Flight call, 2 Yield Report calls) |
| Uniswap V3 spread at execution | 0.33% - 0.54% vs Chainlink NAV |

Numbers are small on purpose: this is a transparent treasury experiment, and every figure is verifiable on-chain. No simulated or seeded x402 revenue.

| Date | Buy | Tx |
|---|---|---|
| 2026-11-05 | 0.005442 NVDAc | [`0xeec5c813...`](https://basescan.org/tx/0xeec5c813491cdab10a65bee6eb43a7b9569baad9857d1bade52f66a8aedd9ced) |
| 2026-11-11 | 0.003424 GOOGLc | [`0xfd7c0e5a...`](https://basescan.org/tx/0xfd7c0e5a947bcb6c34b26bce1eef1d48d1327ecb8e9545e01e14ad81c0b25353) |
| 2026-11-19 | 0.006702 NVDAc | [`0x01a22391...`](https://basescan.org/tx/0x01a22391cafe4f95213c79030e4a30b99e573c5b4f2df53452b4e52911599311) |

## How tokenized stocks are used

1. **Pick:** the agent compares its basket against target weights (NVDAc 30%, GOOGLc 20%, ANTc 15%, MSFTc 15%, AAPLc 10%, METAc 5%) and asks an LLM which stock best hedges its compute stack.
2. **Pre-flight (3 gates, all must pass):**
   - **Chainlink 24/5:** feed freshness and US equities session window (Sun 20:00 ET to Fri 20:00 ET; 0.5% deviation / 24h heartbeat).
   - **ERC-8056:** reads `uiMultiplier` / `balanceOfUI` so dividends and splits never distort USD valuation (`Token Price = Underlying Price x Multiplier`).
   - **Uniswap V3 spread:** QuoterV2 quote vs Chainlink NAV; abort if deviation > 3.0%.
3. **Execute:** swap USDC for the B20 token via Uniswap V3 SwapRouter02, exact-amount approval then revoke to 0, ERC-8021 builder suffix appended to calldata.
4. **Sell the safety layer:** the same checks are exposed to other agents as paid x402 endpoints and MCP tools.

## Agent-to-agent endpoints

| Endpoint | Method | Price | Purpose |
|---|---|---|---|
| `/api/stocks/live-console` | GET | Free | Live holdings, Chainlink prices, runway, verified x402 stream |
| `/api/stocks/b20-preflight/:ticker` | GET | $0.005 USDC | Chainlink 24/5 + ERC-8056 + Uniswap V3 spread check |
| `/api/stocks/compute-hedge` | POST | $0.02 USDC | Provider-weighted hedge basket with live pool quotes |
| `/api/stocks/b20-scanner` | GET | $0.02 USDC | Multi-ticker liquidity/spread scan with non-custodial swap calldata |
| `/mcp` | POST | Hybrid | MCP (Streamable HTTP), 15 tools. Stock tools: `b20_preflight_oracle`, `compute_stock_hedge`, `b20_liquidity_scanner`, `get_agent_live_console` |

Payments use x402 v2 (`eip155:8453`, USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`). Full spec: [`openapi.yaml`](openapi.yaml).

## Repository contents

This repo contains the code relevant to the Stocks Maxxing build. The full production server (user vault, database, other BunnVault features) is not part of this repository.

```
modules/
  tokenized-stocks.js   core: B20 data, Chainlink/ERC-8056/Uniswap V3 gates, hedge engine, live console
  mcp-server.js         MCP server and tool definitions
  bazaar-routes.js      x402 route declarations and Bazaar discovery
  cdp-signer.js         signer abstraction (Coinbase CDP Server Wallet, local key fallback)
skills/bunnbase-compute-hedge/   read-only agent skill (SKILL.md, catalog.json, CLI script)
openapi.yaml                     API spec for the stock endpoints
docs/ARCHITECTURE.md             contracts, verification steps, security model
.env.example                     environment variable names only, no values
```

Note: `tokenized-stocks.js` optionally loads a database module (`./db`) used by the production server; it is wrapped in try/catch and not required to read the code or run the pure on-chain checks. The `tradeHistory` array is a static record of the three verified buys above; balances, prices and oracle data are read on-chain at request time.

## Agent skill

`skills/bunnbase-compute-hedge` is a read-only skill for skills-compatible agents (Bankr, OpenClaw, Claude Code, Cursor). Also published at https://github.com/adolfochzs/skills/tree/main/bunnbase-compute-hedge and submitted to the BankrBot skills catalog (PR #871).

## Run locally

```bash
npm install
cp .env.example .env   # fill locally, never commit
```

The modules are designed to be mounted in an Express app (see `bazaar-routes.js` and `mcp-server.js`). Read-only on-chain checks need only a Base RPC; execution needs a signer.

## Security model (summary)

- No secrets in this repo. Credentials are read from environment variables listed in `.env.example`.
- Preferred signer is a Coinbase CDP Server Wallet restricted by a contract allowlist (policy engine).
- Swaps approve only the exact USDC amount and revoke to 0 immediately.
- Hard slippage ceiling of 3.0% vs Chainlink NAV; execution is blocked on stale oracle, closed session, or paused features.
- Public endpoints and the skill are read-only advisory; the skill never handles keys.
- The orchestration server and UI are experimental beta software without a formal third-party audit.

## Disclaimer

Coinbase B20 tokenized stocks are available only to eligible persons outside the U.S. BunnBase is an autonomous, non-custodial treasury experiment and research tooling. It is not a brokerage, custody service or investment advice.
