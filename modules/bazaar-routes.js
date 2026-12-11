/**
 * modules/bazaar-routes.js
 *
 * ── Bazaar Dynamic Routes — BunnVault x402 Route Manifest ──────────────────
 *
 * Single source of truth for all x402 paid endpoints.
 * Consumed by:
 *   1. paymentMiddleware()  — via toMiddlewareConfig()
 *   2. Discovery endpoints  — via toBazaarManifest()
 *      GET /.well-known/x402-routes
 *      GET /api/x402-routes
 *
 * When Bazaar's crawler fetches the discovery endpoint and a single
 * verify+settle is processed, ALL routes declared here are indexed
 * automatically — no individual per-endpoint payments required.
 *
 * @see https://docs.cdp.coinbase.com/x402/x402-bazaar
 * @see https://github.com/x402-foundation/x402/blob/main/docs/extensions/bazaar.mdx
 */

'use strict';

const { declareDiscoveryExtension } = require('@x402/extensions/bazaar');

// ─────────────────────────────────────────────────────────────────────────────
// Provider metadata (appears in Bazaar listing card)
// ─────────────────────────────────────────────────────────────────────────────
const PROVIDER = {
    name:        'BunnVault',
    url:         'https://bunnvault.xyz',
    description: '100% non-custodial AI-native DeFi & RWA infrastructure on Base Mainnet — Morpho VaultV2 calldata routing, KYA (ERC-8004 + EAS) agent verification, Coinbase B20 stock scanners, and x402 M2M APIs.',
    iconUrl:     'https://bunnvault.xyz/vault/bunnvault-icon.png',
    category:    'DeFi',
    tags:        ['defi', 'morpho', 'erc-4626', 'usdc', 'base', 'ai-agent', 'kya', 'erc-8004', 'eas', 'x402', 'permit2', 'tokenized-stocks', 'b20'],
};

// ─────────────────────────────────────────────────────────────────────────────
// Route definitions — canonical list of all x402 paid endpoints
// ─────────────────────────────────────────────────────────────────────────────
function buildRoutes(payTo) {
    return [
        {
            key:         'POST /api/premium-ask',
            path:        '/api/premium-ask',
            method:      'POST',
            price:       '$0.05',
            network:     'eip155:8453',
            payTo,
            description: 'AI Inference via BunnBase Premium Agent (Gemini 2.5 Flash)',
            mimeType:    'application/json',
            inputExample:  { prompt: 'Analyze Aave v3 yields on Base' },
            inputSchema:   {
                type: 'object',
                properties: {
                    prompt:    { type: 'string', description: 'Your question or task for the AI agent' },
                    sessionId: { type: 'string', description: 'Optional session ID for conversation continuity' },
                },
                required: ['prompt'],
            },
            bodyType:      'json',
            outputExample: { response: 'Analysis complete: current Aave v3 USDC APY is 4.87%...', metadata: { model: 'gemini-2.5-flash', tokens: 312 } },
        },
        {
            key:         'GET /api/vault/apy',
            path:        '/api/vault/apy',
            method:      'GET',
            price:       '$0.005',
            network:     'eip155:8453',
            payTo,
            description: 'BunnVault: Real-time Aave v3 USDC APY feed on Base Mainnet',
            mimeType:    'application/json',
            inputExample:  {},
            inputSchema:   { type: 'object' },
            bodyType:      undefined,
            outputExample: { apy: 0.0487, apyPercent: '4.87%', protocol: 'Aave v3', asset: 'USDC', network: 'Base Mainnet', timestamp: 1724000000 },
        },
        {
            key:         'POST /api/vault/reputation',
            path:        '/api/vault/reputation',
            method:      'POST',
            price:       '$0.005',
            network:     'eip155:8453',
            payTo,
            description: 'BunnVault: On-chain agent reputation oracle via EAS on Base Mainnet',
            mimeType:    'application/json',
            inputExample:  { address: '0x123...abc' },
            inputSchema:   {
                type: 'object',
                properties: {
                    address: { type: 'string', description: 'Agent or wallet address to look up (0x...)' },
                },
                required: ['address'],
            },
            bodyType:      'json',
            outputExample: { trustScore: 85, totalAttestations: 10, history: [], address: '0x...' },
        },
        {
            key:         'POST /api/agents/verify',
            path:        '/api/agents/verify',
            method:      'POST',
            price:       '$0.01',
            network:     'eip155:8453',
            payTo,
            description: 'BunnBase KYA (Know Your Agent) Verifier — Multi-signal ERC-8004 identity, EAS reputation, Base on-chain activity, and x402 manifest liveness check',
            mimeType:    'application/json',
            inputExample:  { address: '0xcDd5CB6ab2b9c5f3D2Bae896CE516b65010C1f4E', agentId: 55673, endpointUrl: 'https://bunnvault.xyz' },
            inputSchema:   {
                type: 'object',
                properties: {
                    address:     { type: 'string', description: 'Agent EVM wallet address on Base Mainnet (0x...)' },
                    agentId:     { type: 'number', description: 'Optional ERC-8004 Identity Registry token ID' },
                    endpointUrl: { type: 'string', description: 'Optional public HTTPS base URL to verify /.well-known/agent.json or x402 manifest liveness' },
                },
            },
            bodyType:      'json',
            outputExample: { verdict: 'VERIFIED_AGENT', kyaTrustScore: 88, signals: { erc8004Registered: true, easTrustScore: 85, manifestLive: true }, attribution: 'bc_hqt3dv37' },
        },
        {
            key:         'POST /api/lend/route',
            path:        '/api/lend/route',
            method:      'POST',
            price:       '$0.02',
            network:     'eip155:8453',
            payTo,
            description: 'BunnVault Morpho Yield & Calldata Router — 100% non-custodial live APY, ERC-4626 previewDeposit, and ready-to-sign approve + deposit/withdraw calldata on Base Mainnet',
            mimeType:    'application/json',
            inputExample:  { wallet: '0x1234567890abcdef1234567890abcdef12345678', amountUsdc: 100, action: 'deposit' },
            inputSchema:   {
                type: 'object',
                properties: {
                    wallet:     { type: 'string', description: 'Caller agent EVM wallet address on Base Mainnet (0x...)' },
                    amountUsdc: { type: 'number', description: 'USDC amount to deposit or withdraw (e.g. 100)' },
                    action:     { type: 'string', enum: ['deposit', 'withdraw'], description: 'ERC-4626 vault action (default: deposit)' },
                },
                required: ['wallet', 'amountUsdc'],
            },
            bodyType:      'json',
            outputExample: { standard: 'ERC-4626', nonCustodial: true, vaultAddress: '0x98FE7d3fd95A44FbFE80c1594F6203Ad8e48D3Fe', liveApy: '2.84%', expectedShares: '99.85', transactions: [{ step: 1, action: 'approve', to: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', data: '0x095ea7b3...' }] },
        },
        {
            key:         'POST /mcp',
            path:        '/mcp',
            method:      'POST',
            price:       '$0.05',
            network:     'eip155:8453',
            payTo,
            description: 'BunnBase MCP Server — Execute tools and queries via Model Context Protocol',
            mimeType:    'application/json',
            inputExample:  { method: 'tools/call', params: { name: 'get_bunncoin_info', arguments: {} } },
            inputSchema:   {
                type: 'object',
                properties: {
                    method: { type: 'string', description: 'MCP method (tools/list, tools/call, etc.)' },
                    params: { type: 'object',  description: 'MCP method parameters' },
                    id:     { type: 'string',  description: 'Optional JSON-RPC request ID' },
                },
                required: ['method'],
            },
            bodyType:      'json',
            outputExample: { jsonrpc: '2.0', result: { content: [{ type: 'text', text: 'BunnCoin (BUNN) address: 0xAF593B89...' }] }, id: '1' },
        },
        {
            key:         'POST /api/bet/place',
            path:        '/api/bet/place',
            method:      'POST',
            price:       '$0.50',
            network:     'eip155:8453',
            payTo,
            description: 'BunnBase Prediction Market — Bet USDC on 1-hour crypto price forecasts. 2x payout if agent loses.',
            mimeType:    'application/json',
            inputExample:  { forecastId: 'fb-BTC-1h-up-12345', amount: 1.00, userAddress: '0x...' },
            inputSchema:   {
                type: 'object',
                properties: {
                    forecastId:  { type: 'string', description: 'Forecast ID from /api/bet/forecasts' },
                    amount:      { type: 'number', description: 'Bet amount in USDC (min $0.50, max $5.00)' },
                    userAddress: { type: 'string', description: 'Your wallet address to receive payouts (0x...)' },
                },
                required: ['forecastId', 'amount'],
            },
            bodyType:      'json',
            outputExample: { status: 'bet_placed', betId: 'bet-9876', potentialPayout: '$2.00 USDC', forecastId: 'fb-BTC-1h-up-12345', resolves: '2026-08-29T15:00:00Z' },
        },
        {
            key:         'GET /api/stocks/b20-preflight/:ticker',
            path:        '/api/stocks/b20-preflight/:ticker',
            method:      'GET',
            price:       '$0.005',
            network:     'eip155:8453',
            payTo,
            description: 'BunnBase B20 Pre-Flight Oracle — Chainlink 24/5 staleness, ERC-8056 dividend multiplier, and Uniswap V3 spread check on Base Mainnet',
            mimeType:    'application/json',
            inputExample:  { ticker: 'NVDA', amountUsdc: '1.00' },
            inputSchema:   {
                type: 'object',
                properties: {
                    ticker:     { type: 'string', description: 'Tokenized stock ticker (e.g. NVDA, GOOGL, AAPL, MSFT, META, TSLA)' },
                    amountUsdc: { type: 'string', description: 'Optional USDC quote size (default 1.00)' },
                },
                required: ['ticker'],
            },
            bodyType:      undefined,
            outputExample: { ticker: 'NVDA', symbol: 'NVDAc', uiMultiplier: 1.000538, oracle: { priceUsd: 184.07, isMarketOpen: true }, dexQuote: { spreadVsOraclePct: 0.89 }, safetyVerdict: { safeToTrade: true } },
        },
        {
            key:         'POST /api/stocks/compute-hedge',
            path:        '/api/stocks/compute-hedge',
            method:      'POST',
            price:       '$0.02',
            network:     'eip155:8453',
            payTo,
            description: 'BunnBase Sovereign Compute-Hedge API — Converts AI agent LLM/GPU compute spend into an actionable Coinbase B20 stock basket on Base Mainnet',
            mimeType:    'application/json',
            inputExample:  { provider: 'gemini', monthlyCostUsd: 25 },
            inputSchema:   {
                type: 'object',
                properties: {
                    provider:       { type: 'string', description: 'Primary AI compute provider (gemini, openai, anthropic, llama, aws, gcp)' },
                    monthlyCostUsd: { type: 'number', description: 'Estimated monthly LLM/GPU compute spend in USD' },
                },
                required: ['monthlyCostUsd'],
            },
            bodyType:      'json',
            outputExample: { model: 'BunnBase Sovereign Compute-Hedge Engine v1', b20HedgeBasket: [{ symbol: 'GOOGLc', weightPct: 30, safeToTradeNow: true }], attribution: 'bc_hqt3dv37' },
        },
        {
            key:         'GET /api/stocks/b20-scanner',
            path:        '/api/stocks/b20-scanner',
            method:      'GET',
            price:       '$0.02',
            network:     'eip155:8453',
            payTo,
            description: 'BunnBase B20 Liquidity & Spread Scanner — Multi-ticker Coinbase B20 scan (Chainlink 24/5, ERC-8056 multiplier, Uniswap V3 spreads vs NAV, and non-custodial swap calldata)',
            mimeType:    'application/json',
            inputExample:  { tickers: 'NVDA,GOOGL,ANT,MSFT,AAPL,META', amountUsdc: '10', recipient: '0x1234567890abcdef1234567890abcdef12345678' },
            inputSchema:   {
                type: 'object',
                properties: {
                    tickers:    { type: 'string', description: 'Comma-separated B20 stock tickers (default: NVDA,GOOGL,ANT,MSFT,AAPL,META)' },
                    amountUsdc: { type: 'string', description: 'USDC trade size to quote & build calldata for (default: 10)' },
                    recipient:  { type: 'string', description: 'Optional caller EVM wallet (0x...) to embed in ready-to-sign Uniswap V3 swap calldata' },
                },
            },
            bodyType:      undefined,
            outputExample: { scannedCount: 6, safeToTradeCount: 5, bestExecutionTicker: 'NVDA', tickers: [{ symbol: 'NVDAc', spreadPct: 0.42, safeToTrade: true }], attribution: 'bc_hqt3dv37' },
        },
    ];
}

/**
 * toMiddlewareConfig(payTo)
 * Returns the route config object expected by paymentMiddleware().
 */
function toMiddlewareConfig(payTo) {
    const routes = buildRoutes(payTo);
    const config = {};

    for (const r of routes) {
        config[r.key] = {
            accepts:     [{ scheme: 'exact', price: r.price, network: r.network, payTo: r.payTo }],
            description: r.description,
            mimeType:    r.mimeType,
            extensions:  declareDiscoveryExtension({
                input:       r.inputExample,
                inputSchema: r.inputSchema,
                ...(r.bodyType ? { bodyType: r.bodyType } : {}),
                output:      { example: r.outputExample },
            }),
        };
    }

    return config;
}

/**
 * toBazaarManifest(payTo)
 * Returns the JSON payload served at /.well-known/x402-routes
 * This is what Bazaar's crawler reads to index ALL endpoints at once.
 */
function toBazaarManifest(payTo) {
    const routes = buildRoutes(payTo);

    return {
        x402Version: 2,
        provider:    PROVIDER,
        paymentCapabilities: {
            protocol: 'x402-v2',
            network: 'eip155:8453',
            settlementSchemes: ['exact-eip3009', 'permit2-ready'],
            gaslessAgentPayments: true,
            asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
            builderAttribution: 'bc_hqt3dv37'
        },
        generatedAt: new Date().toISOString(),
        routes: routes.map(r => ({
            path:        r.path,
            method:      r.method,
            description: r.description,
            accepts: [{
                scheme:  'exact',
                price:   r.price,
                network: r.network,
                payTo:   r.payTo,
                asset:   '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', // USDC on Base
            }],
            extensions: {
                bazaar: {
                    info: {
                        input: {
                            type:   'http',
                            method: r.method,
                            ...(r.bodyType === 'json' && Object.keys(r.inputExample).length > 0
                                ? { bodyExample: r.inputExample }
                                : {}),
                            ...(r.method === 'GET' && Object.keys(r.inputExample).length > 0
                                ? { queryParams: r.inputExample }
                                : {}),
                        },
                        inputSchema: r.inputSchema,
                        output: {
                            type:    'json',
                            example: r.outputExample,
                        },
                    },
                },
            },
            mimeType: r.mimeType,
        })),
    };
}

module.exports = { toMiddlewareConfig, toBazaarManifest, PROVIDER, buildRoutes };
