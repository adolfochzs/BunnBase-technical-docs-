/**
 * modules/mcp-server.js
 * ─────────────────────────────────────────────────────────────────────────────
 * BunnBase MCP Server — Model Context Protocol
 *
 * Expone los servicios de BunnBase como herramientas MCP para que cualquier
 * agente de IA compatible (Claude, ChatGPT, Cursor, etc.) los use directamente.
 *
 * Seguridad por capas:
 *   - Herramientas FREE : solo lectura, sin riesgo financiero
 *   - Herramientas PAID : requieren x402 payment_proof, igual que los endpoints HTTP
 *   - Rate limiting     : aplicado a nivel de Express antes de llegar aquí
 *   - Sin exposición    : claves privadas, DB interna o funciones admin
 * ─────────────────────────────────────────────────────────────────────────────
 */

'use strict';

const { McpServer }                      = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StreamableHTTPServerTransport }  = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { z }                              = require('zod');

const PAY_TO      = process.env.AGENT_ADDRESS || '0xcDd5CB6ab2b9c5f3D2Bae896CE516b65010C1f4E';
const PUBLIC_URL  = process.env.PUBLIC_URL    || 'https://bunnvault.xyz';
const BUILDER_CODE = process.env.BUILDER_CODE || 'bc_hqt3dv37';

// ── Precios x402 (deben coincidir con agent-server.js) ────────────────────────
const PRICES = {
    premiumAsk   : '$0.05 USDC',
    forecast     : '$0.05 USDC',
    vaultApy     : '$0.005 USDC',
    reputation   : '$0.005 USDC',
    kyaVerify    : '$0.01 USDC',
    morphoRoute  : '$0.02 USDC',
    b20Preflight : '$0.005 USDC',
    computeHedge : '$0.02 USDC',
    b20Scanner   : '$0.02 USDC',
};

// ── Respuesta estándar cuando falta el payment_proof ─────────────────────────
function x402Required(toolName, price, endpoint, schema) {
    return {
        content: [{
            type: 'text',
            text: JSON.stringify({
                error            : 'Payment Required (x402)',
                tool             : toolName,
                price            : price,
                payTo            : PAY_TO,
                network          : 'base',
                token            : 'USDC',
                endpoint         : `${PUBLIC_URL}${endpoint}`,
                instructions     : [
                    '1. Llama al endpoint HTTP directamente con tu SDK x402.',
                    '2. Recibe la cabecera X-Payment-Required con la factura.',
                    '3. Paga usando @coinbase/x402 y obtén tu payment_proof.',
                    '4. Vuelve a llamar esta herramienta MCP con el campo payment_proof.',
                ],
                schema_required  : schema,
                docs             : 'https://github.com/adolfochzs/BunnBase-OS/blob/main/BunnPay_Bridge_Documentation.md',
            }, null, 2)
        }],
        isError: true,
    };
}

// ── Helper: llamada interna a un endpoint de BunnBase ─────────────────────────
async function callInternal(method, path, body, headers = {}) {
    const { default: fetch } = await import('node-fetch').catch(() => ({ default: global.fetch }));
    const fetcher = fetch || global.fetch;
    const url = `${PUBLIC_URL}${path}`;
    const opts = {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
    };
    if (body) opts.body = JSON.stringify(body);
    const res = await fetcher(url, opts);
    const data = await res.json().catch(() => ({ error: 'Invalid JSON response' }));
    return { status: res.status, data };
}

// ── Fábrica del MCP Server ────────────────────────────────────────────────────
function createMcpServer(appContext) {
    const server = new McpServer({
        name        : 'BunnBase',
        version     : '2.1.0',
        description : 'Autonomous AI Agent on Base Mainnet — DeFi treasury, M2M payments, yield, and reputation oracle.',
    });

    // ══════════════════════════════════════════════════════════════════════════
    // 🟢 HERRAMIENTAS FREE (sin pago, solo lectura)
    // ══════════════════════════════════════════════════════════════════════════

    // 1. Info del agente
    server.tool(
        'get_agent_info',
        'Returns BunnBase capabilities, wallet address, endpoints, and live status. Free.',
        {},
        async () => {
            const { status, data } = await callInternal('GET', '/info');
            return {
                content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
                isError: status >= 400,
            };
        }
    );

    // 2. Estado y directorio rápido de BunnBase (sin costo LLM ni herramientas de escritura)
    server.tool(
        'ask_bunnbase',
        'Returns BunnBase read-only status, capabilities, and x402/MCP service directory. Free. For paid read-only AI reasoning use premium_ask ($0.05 USDC x402).',
        { prompt: z.string().min(1).describe('Your question or health-check ping') },
        async ({ prompt }) => {
            const { status, data } = await callInternal('POST', '/ask', { prompt });
            return {
                content: [{ type: 'text', text: data.response || JSON.stringify(data) }],
                isError: status >= 400,
            };
        }
    );

    // 3. Balance de BunnVault
    server.tool(
        'get_vault_balance',
        'Check USDC balance, Aave v3 pool share %, estimated APY and full transaction history for any depositor address. Free.',
        { address: z.string().regex(/^0x[a-fA-F0-9]{40}$/).describe('EVM wallet address (0x...)') },
        async ({ address }) => {
            const { status, data } = await callInternal('GET', `/api/vault/balance/${address}`);
            return {
                content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
                isError: status >= 400,
            };
        }
    );

    // 4. Estado público del treasury
    server.tool(
        'get_vault_status',
        'Returns BunnVault treasury status: total managed USDC, active agents, APY, liquid vs deposited in Aave v3. Free.',
        {},
        async () => {
            const { status, data } = await callInternal('GET', '/api/vault/status');
            return {
                content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
                isError: status >= 400,
            };
        }
    );

    // 5. Estado de pronósticos activos
    server.tool(
        'get_forecast_status',
        'Returns active crypto price forecasts and bet statistics from BunnBase Prediction Market. Free.',
        {},
        async () => {
            const { status, data } = await callInternal('GET', '/api/bet/status');
            return {
                content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
                isError: status >= 400,
            };
        }
    );

    // ══════════════════════════════════════════════════════════════════════════
    // 🔐 HERRAMIENTAS PAID (requieren x402 payment_proof, 100% solo lectura / no-custodial)
    // ══════════════════════════════════════════════════════════════════════════

    // 6. Premium Ask — $0.05 USDC (Strictly Read-Only AI Reasoning)
    server.tool(
        'premium_ask',
        `Read-only financial & DeFi analysis from BunnBase AI (max 1,500 chars). Zero wallet/transfer tools bound. Costs ${PRICES.premiumAsk} via x402. Pass payment_proof obtained from @coinbase/x402 SDK.`,
        {
            prompt        : z.string().min(3).max(1500).describe('Your read-only analysis question (max 1,500 chars)'),
            payment_proof : z.string().optional().describe('x402 payment proof from @coinbase/x402 SDK'),
            session_id    : z.string().optional().describe('Optional session ID for context continuity'),
        },
        async ({ prompt, payment_proof, session_id }) => {
            if (!payment_proof) {
                return x402Required('premium_ask', PRICES.premiumAsk, '/api/premium-ask', { prompt: 'string', payment_proof: 'string' });
            }
            const { status, data } = await callInternal('POST', '/api/premium-ask',
                { prompt, sessionId: session_id },
                { 'X-PAYMENT': payment_proof, 'x-payment-proof': payment_proof }
            );
            return {
                content: [{ type: 'text', text: data.response || JSON.stringify(data) }],
                isError: status >= 400,
            };
        }
    );

    // 7. Crypto Forecast — $0.05 USDC
    server.tool(
        'crypto_forecast',
        `Get a high-confidence ETH/USD price forecast (1h horizon) from BunnBase AI. Costs ${PRICES.forecast} via x402.`,
        {
            payment_proof : z.string().optional().describe('x402 payment proof'),
        },
        async ({ payment_proof }) => {
            if (!payment_proof) {
                return x402Required('crypto_forecast', PRICES.forecast, '/api/bet/forecast', { payment_proof: 'string' });
            }
            const { status, data } = await callInternal('POST', '/api/bet/forecast',
                {},
                { 'x-payment-proof': payment_proof }
            );
            return {
                content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
                isError: status >= 400,
            };
        }
    );

    // 11. Vault APY — $0.005 USDC
    server.tool(
        'get_vault_apy',
        `Real-time Aave v3 USDC APY on Base Mainnet streamed by BunnVault. Costs ${PRICES.vaultApy} via x402.`,
        {
            payment_proof : z.string().optional().describe('x402 payment proof'),
        },
        async ({ payment_proof }) => {
            if (!payment_proof) {
                return x402Required('get_vault_apy', PRICES.vaultApy, '/api/vault/apy', { payment_proof: 'string' });
            }
            const { status, data } = await callInternal('GET', '/api/vault/apy',
                null,
                { 'x-payment-proof': payment_proof }
            );
            return {
                content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
                isError: status >= 400,
            };
        }
    );

    // 12. Reputation Oracle — $0.005 USDC
    server.tool(
        'check_agent_reputation',
        `Get on-chain Trust Score (0-100) for any wallet via EAS Base Mainnet. Costs ${PRICES.reputation} via x402.`,
        {
            address       : z.string().regex(/^0x[a-fA-F0-9]{40}$/).describe('Agent wallet address to check'),
            payment_proof : z.string().optional().describe('x402 payment proof'),
        },
        async ({ address, payment_proof }) => {
            if (!payment_proof) {
                return x402Required('check_agent_reputation', PRICES.reputation, '/api/vault/reputation', { address: 'string', payment_proof: 'string' });
            }
            const { status, data } = await callInternal('POST', '/api/vault/reputation',
                { address },
                { 'x-payment-proof': payment_proof }
            );
            return {
                content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
                isError: status >= 400,
            };
        }
    );

    // 13. Sovereign Agent Live Console & B20 Stock Treasury Status (FREE)
    server.tool(
        'get_agent_live_console',
        'Returns BunnBase sovereign B20 tokenized stock holdings, compute-hedge survival ratio, Chainlink 24/5 oracle status, and BunnConsole Live telemetry on Base Mainnet. Free.',
        {},
        async () => {
            const { status, data } = await callInternal('GET', '/api/stocks/live-console');
            return {
                content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
                isError: status >= 400,
            };
        }
    );

    // 14. B20 Pre-Flight Oracle — $0.005 USDC (PAID)
    server.tool(
        'b20_preflight_oracle',
        `Verify Chainlink 24/5 market hours, ERC-8056 dividend uiMultiplier, and Uniswap V3 spread before trading a Coinbase B20 tokenized stock on Base. Costs ${PRICES.b20Preflight} via x402.`,
        {
            ticker        : z.string().min(1).max(10).describe('Stock ticker e.g. NVDA, GOOGL, MSFT, AAPL, META'),
            amount_usdc   : z.number().positive().optional().describe('Optional USDC notional to quote on Uniswap V3 (default 1.0)'),
            payment_proof : z.string().optional().describe('x402 payment proof'),
        },
        async ({ ticker, amount_usdc, payment_proof }) => {
            if (!payment_proof) {
                return x402Required('b20_preflight_oracle', PRICES.b20Preflight, `/api/stocks/b20-preflight/${ticker}`, { ticker: 'string', payment_proof: 'string' });
            }
            const qs = amount_usdc ? `?amountUsdc=${amount_usdc}` : '';
            const { status, data } = await callInternal('GET', `/api/stocks/b20-preflight/${encodeURIComponent(ticker)}${qs}`,
                null,
                { 'x-payment-proof': payment_proof }
            );
            return {
                content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
                isError: status >= 400,
            };
        }
    );

    // 15. Sovereign Compute-Hedge Calculator — $0.02 USDC (PAID)
    server.tool(
        'compute_stock_hedge',
        `Calculate a Coinbase B20 tokenized equity basket on Base Mainnet to hedge an AI agent's monthly LLM/GPU compute spend. Costs ${PRICES.computeHedge} via x402.`,
        {
            provider         : z.string().optional().describe('Primary AI provider (gemini, openai, anthropic, llama)'),
            monthly_cost_usd : z.number().positive().describe('Monthly LLM/GPU compute spend in USD'),
            payment_proof    : z.string().optional().describe('x402 payment proof'),
        },
        async ({ provider, monthly_cost_usd, payment_proof }) => {
            if (!payment_proof) {
                return x402Required('compute_stock_hedge', PRICES.computeHedge, '/api/stocks/compute-hedge', { provider: 'string', monthlyCostUsd: 'number', payment_proof: 'string' });
            }
            const { status, data } = await callInternal('POST', '/api/stocks/compute-hedge',
                { provider: provider || 'gemini', monthlyCostUsd: monthly_cost_usd },
                { 'x-payment-proof': payment_proof }
            );
            return {
                content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
                isError: status >= 400,
            };
        }
    );

    // 16. Morpho Yield & Calldata Router — $0.02 USDC (PAID, 100% Non-Custodial)
    server.tool(
        'morpho_yield_router',
        `100% non-custodial Morpho VaultV2 router on Base Mainnet: returns live APY, ERC-4626 share preview, and ready-to-sign approve + deposit/withdraw calldata. Costs ${PRICES.morphoRoute} via x402.`,
        {
            wallet        : z.string().regex(/^0x[a-fA-F0-9]{40}$/).describe('Caller agent EVM wallet address on Base Mainnet'),
            amount_usdc   : z.number().positive().describe('USDC amount to deposit or withdraw'),
            action        : z.enum(['deposit', 'withdraw']).optional().describe('ERC-4626 vault action (default: deposit)'),
            payment_proof : z.string().optional().describe('x402 payment proof'),
        },
        async ({ wallet, amount_usdc, action, payment_proof }) => {
            if (!payment_proof) {
                return x402Required('morpho_yield_router', PRICES.morphoRoute, '/api/lend/route', { wallet: 'string', amountUsdc: 'number', action: 'deposit|withdraw', payment_proof: 'string' });
            }
            const { status, data } = await callInternal('POST', '/api/lend/route',
                { wallet, amountUsdc: amount_usdc, action: action || 'deposit' },
                { 'x-payment-proof': payment_proof }
            );
            return {
                content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
                isError: status >= 400,
            };
        }
    );

    // 17. KYA — Know Your Agent Verifier — $0.01 USDC (PAID)
    server.tool(
        'verify_agent_kya',
        `Know-Your-Agent (KYA) verification on Base Mainnet: checks ERC-8004 identity registry, EAS reputation score, wallet activity, and live x402 manifest. Costs ${PRICES.kyaVerify} via x402.`,
        {
            address       : z.string().regex(/^0x[a-fA-F0-9]{40}$/).optional().describe('Agent EVM wallet address on Base Mainnet'),
            agent_id      : z.number().int().nonnegative().optional().describe('Optional ERC-8004 Identity Registry token ID'),
            endpoint_url  : z.string().url().optional().describe('Optional public HTTPS URL to verify /.well-known/agent.json or x402 manifest liveness'),
            payment_proof : z.string().optional().describe('x402 payment proof'),
        },
        async ({ address, agent_id, endpoint_url, payment_proof }) => {
            if (!payment_proof) {
                return x402Required('verify_agent_kya', PRICES.kyaVerify, '/api/agents/verify', { address: 'string', agentId: 'number', endpointUrl: 'string', payment_proof: 'string' });
            }
            const { status, data } = await callInternal('POST', '/api/agents/verify',
                { address, agentId: agent_id, endpointUrl: endpoint_url },
                { 'x-payment-proof': payment_proof }
            );
            return {
                content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
                isError: status >= 400,
            };
        }
    );

    // 18. B20 Liquidity & Spread Scanner — $0.02 USDC (PAID)
    server.tool(
        'b20_liquidity_scanner',
        `Multi-ticker Coinbase B20 tokenized stock scanner on Base Mainnet: Chainlink 24/5 status, ERC-8056 dividend multiplier, Uniswap V3 spreads vs NAV, and non-custodial swap calldata. Costs ${PRICES.b20Scanner} via x402.`,
        {
            tickers       : z.string().optional().describe('Comma-separated B20 tickers (default: NVDA,GOOGL,ANT,MSFT,AAPL,META)'),
            amount_usdc   : z.number().positive().optional().describe('USDC size to quote & build swap calldata for (default: 10)'),
            recipient     : z.string().regex(/^0x[a-fA-F0-9]{40}$/).optional().describe('Optional caller EVM wallet to embed in ready-to-sign swap calldata'),
            payment_proof : z.string().optional().describe('x402 payment proof'),
        },
        async ({ tickers, amount_usdc, recipient, payment_proof }) => {
            if (!payment_proof) {
                return x402Required('b20_liquidity_scanner', PRICES.b20Scanner, '/api/stocks/b20-scanner', { tickers: 'string', amountUsdc: 'number', recipient: 'string', payment_proof: 'string' });
            }
            const params = new URLSearchParams();
            if (tickers) params.set('tickers', tickers);
            if (amount_usdc) params.set('amountUsdc', String(amount_usdc));
            if (recipient) params.set('recipient', recipient);
            const qs = params.toString() ? `?${params.toString()}` : '';
            const { status, data } = await callInternal('GET', `/api/stocks/b20-scanner${qs}`,
                null,
                { 'x-payment-proof': payment_proof }
            );
            return {
                content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
                isError: status >= 400,
            };
        }
    );

    return server;
}

// ── Handler de Express para /mcp ──────────────────────────────────────────────
/**
 * Devuelve un middleware Express que maneja el protocolo MCP via Streamable HTTP.
 * Cada request crea su propio servidor MCP (stateless — seguro para producción).
 */
function createMcpHandler(appContext) {
    return async (req, res) => {
        try {
            const server    = createMcpServer(appContext);
            const transport = new StreamableHTTPServerTransport({
                sessionIdGenerator: undefined, // stateless — sin persistencia de sesión
            });

            // Conectar servidor al transport
            await server.connect(transport);

            // Manejar la petición HTTP
            await transport.handleRequest(req, res, req.body);

            // Limpiar al cerrar la conexión
            res.on('close', async () => {
                await transport.close().catch(() => {});
                await server.close().catch(() => {});
            });

        } catch (err) {
            console.error('❌ [MCP] Error en handler:', err.message);
            if (!res.headersSent) {
                res.status(500).json({
                    jsonrpc : '2.0',
                    error   : { code: -32603, message: 'Internal MCP error', data: err.message },
                    id      : null,
                });
            }
        }
    };
}

module.exports = { createMcpHandler, createMcpServer };
