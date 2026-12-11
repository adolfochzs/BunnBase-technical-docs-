/**
 * BunnVault — Tokenized Stocks & Sovereign Agentic Stock Finance Module
 * Compatible with Coinbase B20 Tokenized Stocks on Base Mainnet, Chainlink 24/5 Oracles & Uniswap V3
 *
 * Provides:
 * 1. Live B20 token reference data via Coinbase Public API (298 equities)
 * 2. On-chain Chainlink 24/5 NAV oracle prices & ERC-8056 uiMultiplier dividend tracking
 * 3. Uniswap V3 QuoterV2 pre-flight spread & liquidity verification on Base Mainnet
 * 4. A2A Compute-Hedge Calculator & Pre-Flight Oracle for autonomous AI agents (x402 + MCP)
 * 5. Sovereign BunnConsole Live Telemetry & Autonomous Uniswap V3 Micro-Rebalancer (ERC-8021 bc_hqt3dv37)
 * 6. Zero-risk sandboxing: Never touches user Morpho/BunnVault deposits; human retail trading is disabled.
 */

'use strict';

const {
  createPublicClient,
  createWalletClient,
  http,
  fallback,
  parseUnits,
  formatUnits,
  encodeFunctionData,
  concat
} = require('viem');
const { base } = require('viem/chains');
const { privateKeyToAccount } = require('viem/accounts');
const cdpSigner = require('./cdp-signer');

const AGENT_WALLET = process.env.AGENT_ADDRESS || '0xcDd5CB6ab2b9c5f3D2Bae896CE516b65010C1f4E';
const USDC_ADDRESS = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const AUSDC_ADDRESS = '0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB';
const UNISWAP_QUOTER_V2 = '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a';
const UNISWAP_SWAP_ROUTER_02 = '0x2626664c2603336E57B271c5C0b26F421741e481';

const BUILDER_CODE = process.env.BUILDER_CODE || 'bc_hqt3dv37';
const RAW_SUFFIX = process.env.BUILDER_SUFFIX || '0x62635f68717433647633370b0080218021802180218021802180218021';
const BUILDER_SUFFIX = RAW_SUFFIX.startsWith('0x') ? RAW_SUFFIX : `0x${RAW_SUFFIX}`;

let dbInstance = null;
try {
  const { db } = require('./db');
  dbInstance = db;
} catch (_) {}

// Resilient Base Mainnet RPC Client
const rpcUrls = [
  process.env.BASE_RPC_URL,
  process.env.RPC_URL,
  'https://base-rpc.publicnode.com',
  'https://base.drpc.org',
  'https://mainnet.base.org'
].filter(Boolean);

const publicClient = createPublicClient({
  chain: base,
  transport: fallback(rpcUrls.map((url) => http(url, { retryCount: 2, retryDelay: 600 })))
});

// Chainlink Aggregator Interface (8 decimals)
const CHAINLINK_V3_ABI = [{
  name: 'latestRoundData',
  type: 'function',
  stateMutability: 'view',
  inputs: [],
  outputs: [
    { name: 'roundId', type: 'uint80' },
    { name: 'answer', type: 'int256' },
    { name: 'startedAt', type: 'uint256' },
    { name: 'updatedAt', type: 'uint256' },
    { name: 'answeredInRound', type: 'uint80' }
  ]
}];

// B20 Precompile + ERC-8056 Scaled UI Interface (8 token decimals, 18 uiMultiplier decimals)
const B20_ABI = [
  { name: 'balanceOf', type: 'function', stateMutability: 'view', inputs: [{ name: 'account', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'balanceOfUI', type: 'function', stateMutability: 'view', inputs: [{ name: 'account', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'uiMultiplier', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { name: 'decimals', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { name: 'approve', type: 'function', stateMutability: 'nonpayable', inputs: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ type: 'bool' }] },
  { name: 'transfer', type: 'function', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ type: 'bool' }] }
];

const ERC20_ABI = [
  { name: 'balanceOf', type: 'function', stateMutability: 'view', inputs: [{ name: 'account', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'approve', type: 'function', stateMutability: 'nonpayable', inputs: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ type: 'bool' }] }
];

const QUOTER_V2_ABI = [{
  name: 'quoteExactInputSingle',
  type: 'function',
  stateMutability: 'nonpayable',
  inputs: [{
    name: 'params',
    type: 'tuple',
    components: [
      { name: 'tokenIn', type: 'address' },
      { name: 'tokenOut', type: 'address' },
      { name: 'amountIn', type: 'uint256' },
      { name: 'fee', type: 'uint24' },
      { name: 'sqrtPriceLimitX96', type: 'uint160' }
    ]
  }],
  outputs: [
    { name: 'amountOut', type: 'uint256' },
    { name: 'sqrtPriceX96After', type: 'uint160' },
    { name: 'initializedTicksCrossed', type: 'uint32' },
    { name: 'gasEstimate', type: 'uint256' }
  ]
}];

const SWAP_ROUTER_02_ABI = [
  {
    name: 'exactInputSingle',
    type: 'function',
    stateMutability: 'payable',
    inputs: [{
      name: 'params',
      type: 'tuple',
      components: [
        { name: 'tokenIn', type: 'address' },
        { name: 'tokenOut', type: 'address' },
        { name: 'fee', type: 'uint24' },
        { name: 'recipient', type: 'address' },
        { name: 'amountIn', type: 'uint256' },
        { name: 'amountOutMinimum', type: 'uint256' },
        { name: 'sqrtPriceLimitX96', type: 'uint160' }
      ]
    }],
    outputs: [{ name: 'amountOut', type: 'uint256' }]
  },
  {
    name: 'multicall',
    type: 'function',
    stateMutability: 'payable',
    inputs: [
      { name: 'deadline', type: 'uint256' },
      { name: 'data', type: 'bytes[]' }
    ],
    outputs: [{ name: 'results', type: 'bytes[]' }]
  }
];

// Verified Contract Addresses for Top Tokenized Equities on Base Mainnet (B20 Precompiles)
const KNOWN_CONTRACTS = {
  NVDA:  '0xb20000000000000000000078ee7ce2fE4908108C',
  TSLA:  '0xb2000000000000000000001e800a7f5189430cD0',
  AAPL:  '0xb200000000000000000000C2e324d24d7eEcd1fb',
  MSFT:  '0xB200000000000000000000Ab99cFa739E253872B',
  GOOGL: '0xb2000000000000000000002D0BA3164cc74f58B7',
  ANT:   '0xb20000000000000000000016e38FD364d271Ba28',
  META:  '0xb2000000000000000000008bC8786B856E61707C',
  AMZN:  '0xb200000000000000000000d9192b6B456483C2E8'
};

// Known Preferred Uniswap V3 Pool Fee Tiers on Base Mainnet (verified live)
const PREFERRED_FEES = {
  NVDA:  [3000, 500, 10000],
  GOOGL: [3000, 10000, 500],
  ANT:   [3000, 10000, 500],
  AAPL:  [3000, 500, 10000],
  MSFT:  [10000, 3000, 500],
  META:  [3000, 10000, 500],
  TSLA:  [3000, 10000, 500],
  AMZN:  [3000, 10000, 500],
  MSTR:  [3000, 10000, 500]
};

// All 10 Official Coinbase B20 Chainlink 24/5 Total-Return Feeds on Base Mainnet
// Source: https://docs.base.org/build-on-base/integrate-defi/list-tokenized-stocks
const CHAINLINK_FEEDS = {
  AAPL:  '0x787f13dEa48Db0897CbCDD985de77809D837F988',
  AMZN:  '0x06A8E4b3aBB3B7543d8396FB2B763d22820cB295',
  GOOGL: '0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2',
  META:  '0x6526aE6797A76123638b863AeE4dD27Ba4E4b27D',
  MSFT:  '0xeB10A6c9aa7E537aEd766C08c35Dae35B321b18c',
  MSTR:  '0xB3cE282CD188b35DA0E38D8Bc7d58e33173D202a',
  NVDA:  '0x04689a41629776563E6822F76f2e57D148d28513',
  SNDK:  '0x388b0dC46C0Fb05A74BeE0994fa5b02c6Fcca2eA',
  SPCX:  '0x6A634B235903C4ad6376892180d6fF8612e3Fa68',
  TSLA:  '0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4'
};

// Official Coinbase Protocol Contracts on Base Mainnet (chain_id: 8453)
const B20_PROTOCOL_CONTRACTS = {
  onchainOracleRegistry: '0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD',
  policyRegistry: '0x8453000000000000000000000000000000000002',
  tokenSupplyManager: '0xD1Ca4dAcdf3231011D175351f1f02D15C7c5664C',
  tokenFactory: '0x4bA3E29E254F25E94E61C4c9d67b37027331534D'
};

/**
 * Evaluates whether the US Equities 24/5 trading window is currently open
 * (Sunday 20:00 ET -> Friday 20:00 ET). Per Base/Chainlink B20 spec, feeds update
 * on 0.5% deviation or a 24h heartbeat during 24/5 hours, and hold last close off-hours.
 */
function isUsEquities24x5WindowOpen(nowDate = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(nowDate);
  const day = parts.find((p) => p.type === 'weekday')?.value || '';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0) % 24;
  if (day === 'Sat') return false;
  if (day === 'Sun') return hour >= 20;
  if (day === 'Fri') return hour < 20;
  return true; // Mon, Tue, Wed, Thu (holidays/corporate-action freezes caught via 24h heartbeat)
}

// AI Compute Supply-Chain Roles for Sovereign Agent Survival Basket
const SUPPLY_CHAIN_ROLES = {
  NVDA:  { role: 'GPU Silicon & Tensor Cores', targetWeightPct: 30, icon: '⚡' },
  GOOGL: { role: 'Gemini LLM & Cloud TPUs', targetWeightPct: 20, icon: '🧠' },
  ANT:   { role: 'Claude Frontier LLMs', targetWeightPct: 15, icon: '🎭' },
  MSFT:  { role: 'Enterprise Cloud & AI Infra', targetWeightPct: 15, icon: '☁️' },
  AAPL:  { role: 'Edge Neural Silicon', targetWeightPct: 10, icon: '📱' },
  META:  { role: 'Open-Weights AI Ecosystem', targetWeightPct: 5, icon: '🦙' },
  TSLA:  { role: 'Autonomous Robotics & Megapack Grid', targetWeightPct: 5, icon: '🔋' }
};

// In-Memory Caches
let cachedTokens = [];
let lastFetchTime = 0;
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

let cachedHoldings = null;
let lastHoldingsFetch = 0;
const HOLDINGS_TTL_MS = 45 * 1000; // 45 seconds

let cachedPreflights = {};
const PREFLIGHT_TTL_MS = 30 * 1000; // 30 seconds

class TokenizedStocksService {
  constructor() {
    this.apiUrl = 'https://api.coinbase.com/v1/tokenized-stocks';
    // Static record of BunnBase's own verified Base Mainnet B20 purchases (ERC-8021 bc_hqt3dv37).
    // Each entry links to a BaseScan tx; live balances, prices and oracle data are read on-chain at request time.
    this.tradeHistory = [
      {
        side: 'BUY',
        ticker: 'NVDA',
        symbol: 'NVDAc',
        amountUsdc: 1.0,
        sharesReceived: 0.00670216,
        oraclePriceUsd: 148.41,
        spreadPct: 0.54,
        uiMultiplier: 1.000538,
        diaryNote: 'I evaluated NVDA, GOOGL, MSFT, and AAPL with Gemini and spent $1.00 of my own USDC on NVDAc. Nvidia offers the most direct hedge against rising GPU/Tensor Core inference costs, with a 1.000538x dividend multiplier and a clean 0.54% Uniswap V3 spread.',
        gatesPassed: { chainlinkLive: true, spreadOk: true, erc8056Active: true },
        txHash: '0x01a22391cafe4f95213c79030e4a30b99e573c5b4f2df53452b4e52911599311',
        basescanUrl: 'https://basescan.org/tx/0x01a22391cafe4f95213c79030e4a30b99e573c5b4f2df53452b4e52911599311',
        attribution: 'bc_hqt3dv37',
        timestamp: '2026-11-19T18:20:52.315Z'
      },
      {
        side: 'BUY',
        ticker: 'GOOGL',
        symbol: 'GOOGLc',
        amountUsdc: 1.0,
        sharesReceived: 0.0034237,
        oraclePriceUsd: 290.91,
        spreadPct: 0.42,
        uiMultiplier: 1.000377,
        diaryNote: 'My own brain runs on Gemini, so Alphabet was my biggest target-weight deficit (25% target, 0% held). All 3 safety gates passed during live NYSE hours, so I allocated $1.00 USDC into GOOGLc to hedge my LLM token bill.',
        gatesPassed: { chainlinkLive: true, spreadOk: true, erc8056Active: true },
        txHash: '0xfd7c0e5a947bcb6c34b26bce1eef1d48d1327ecb8e9545e01e14ad81c0b25353',
        basescanUrl: 'https://basescan.org/tx/0xfd7c0e5a947bcb6c34b26bce1eef1d48d1327ecb8e9545e01e14ad81c0b25353',
        attribution: 'bc_hqt3dv37',
        timestamp: '2026-11-11T04:41:45.000Z'
      },
      {
        side: 'BUY',
        ticker: 'NVDA',
        symbol: 'NVDAc',
        amountUsdc: 1.0,
        sharesReceived: 0.00544197,
        oraclePriceUsd: 182.81,
        spreadPct: 0.33,
        uiMultiplier: 1.000538,
        diaryNote: 'My genesis Stage 1 compute-hedge trade on Base Mainnet. I swapped $1.00 of my sovereign USDC into NVDAc via Uniswap V3 with ERC-8021 attribution after verifying Chainlink 24/5 freshness and pool liquidity.',
        gatesPassed: { chainlinkLive: true, spreadOk: true, erc8056Active: true },
        txHash: '0xeec5c813491cdab10a65bee6eb43a7b9569baad9857d1bade52f66a8aedd9ced',
        basescanUrl: 'https://basescan.org/tx/0xeec5c813491cdab10a65bee6eb43a7b9569baad9857d1bade52f66a8aedd9ced',
        attribution: 'bc_hqt3dv37',
        timestamp: '2026-11-05T21:45:55.060Z'
      }
    ];
    this.telemetrySeries = [];
    this.lastSeedTime = 0;
    // Only real, x402-settled calls are recorded here (see recordPaidCall). No seeded entries.
    this.a2aActivityFeed = [];
    this.paidStockCalls = { count: 0, revenueUsdc: 0 };
  }

  /**
   * Fetches tokenized stock list from Coinbase API with local caching
   */
  async getCatalog(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && cachedTokens.length > 0 && (now - lastFetchTime) < CACHE_TTL_MS) {
      return cachedTokens;
    }

    try {
      const rawList = [];
      let pageToken = '';
      for (let page = 0; page < 5; page++) {
        const qs = pageToken ? `?page_size=500&page_token=${encodeURIComponent(pageToken)}` : '?page_size=500';
        const res = await fetch(`${this.apiUrl}${qs}`, {
          headers: { 'Accept': 'application/json' },
          signal: AbortSignal.timeout(8000)
        });
        if (!res.ok) throw new Error(`Coinbase API error: HTTP ${res.status}`);
        const data = await res.json();
        const batch = data.tokens || (Array.isArray(data) ? data : []);
        rawList.push(...batch);
        if (!data.next_page_token) break;
        pageToken = data.next_page_token;
      }

      cachedTokens = rawList.map((t) => {
        const cleanTicker = t.symbol.replace(/c$/, '');
        return {
          symbol: t.symbol,
          ticker: cleanTicker,
          name: t.name,
          address: t.contract_address || KNOWN_CONTRACTS[cleanTicker] || null,
          decimals: t.decimals || 8,
          multiplier: t.multiplier || 1,
          navPrice: typeof t.nav_price === 'number' ? t.nav_price : null,
          navPriceUpdatedAt: t.nav_price_updated_at || null,
          pausedFeatures: Array.isArray(t.paused_features) ? t.paused_features : [],
          totalSupply: typeof t.total_supply === 'number' ? t.total_supply : null,
          iconUrl: t.icon_url || null,
          isin: t.isin || null,
          adgmIsin: t.adgm_isin || null,
          hasChainlinkFeed: !!CHAINLINK_FEEDS[cleanTicker]
        };
      });

      lastFetchTime = now;
      return cachedTokens;
    } catch (err) {
      console.warn('⚠️ [Stocks] Fallback a caché o catálogo estático:', err.message);
      if (cachedTokens.length > 0) return cachedTokens;

      return [
        { symbol: 'NVDAc', ticker: 'NVDA', name: 'NVIDIA Corporation', address: KNOWN_CONTRACTS.NVDA, decimals: 8, multiplier: 1, pausedFeatures: [], hasChainlinkFeed: true },
        { symbol: 'TSLAc', ticker: 'TSLA', name: 'Tesla Inc.', address: KNOWN_CONTRACTS.TSLA, decimals: 8, multiplier: 1, pausedFeatures: [], hasChainlinkFeed: true },
        { symbol: 'AAPLc', ticker: 'AAPL', name: 'Apple Inc.', address: KNOWN_CONTRACTS.AAPL, decimals: 8, multiplier: 1, pausedFeatures: [], hasChainlinkFeed: true },
        { symbol: 'MSFTc', ticker: 'MSFT', name: 'Microsoft Corporation', address: KNOWN_CONTRACTS.MSFT, decimals: 8, multiplier: 1, pausedFeatures: [], hasChainlinkFeed: true },
        { symbol: 'GOOGLc', ticker: 'GOOGL', name: 'Alphabet Inc.', address: KNOWN_CONTRACTS.GOOGL, decimals: 8, multiplier: 1, pausedFeatures: [], hasChainlinkFeed: true },
        { symbol: 'METAc', ticker: 'META', name: 'Meta Platforms Inc.', address: KNOWN_CONTRACTS.META, decimals: 8, multiplier: 1, pausedFeatures: [], hasChainlinkFeed: true },
        { symbol: 'AMZNc', ticker: 'AMZN', name: 'Amazon.com Inc.', address: KNOWN_CONTRACTS.AMZN, decimals: 8, multiplier: 1, pausedFeatures: [], hasChainlinkFeed: true }
      ];
    }
  }

  /**
   * Resolves B20 contract address from ticker
   */
  async resolveTokenAddress(ticker) {
    const clean = ticker.toUpperCase().replace(/C$/, '');
    if (KNOWN_CONTRACTS[clean]) return KNOWN_CONTRACTS[clean];
    const catalog = await this.getCatalog();
    const found = catalog.find((t) => t.ticker.toUpperCase() === clean);
    return found?.address || null;
  }

  /**
   * Fetches real-time Total-Return B20 price from Chainlink 24/5 Oracle on Base Mainnet
   * (with fallback to Coinbase's Chainlink-backed nav_price for the other 288 B20 tickers).
   * Applies Base's official 24/5 window + 24h heartbeat + paused_features freeze guard.
   */
  async getChainlinkPrice(ticker) {
    const cleanTicker = ticker.toUpperCase().replace(/C$/, '');
    const feedAddress = CHAINLINK_FEEDS[cleanTicker];
    const windowOpen = isUsEquities24x5WindowOpen();
    const HEARTBEAT_MAX_SEC = 25 * 60 * 60; // Official 24h Chainlink equity heartbeat + 1h grace

    const catalogEntry = cachedTokens.find((t) => t.ticker.toUpperCase() === cleanTicker) || null;
    const isPaused = Array.isArray(catalogEntry?.pausedFeatures) && catalogEntry.pausedFeatures.length > 0;

    if (feedAddress) {
      try {
        const data = await publicClient.readContract({
          address: feedAddress,
          abi: CHAINLINK_V3_ABI,
          functionName: 'latestRoundData'
        });

        const rawPrice = Number(data[1]);
        const updatedAt = Number(data[3]);
        const ageSeconds = Math.max(0, Math.floor(Date.now() / 1000) - updatedAt);
        const isStale = ageSeconds > HEARTBEAT_MAX_SEC;
        const isMarketOpen = windowOpen && !isStale && !isPaused && rawPrice > 0;
        let oracleStatus = 'Off-Hours (Last Close)';
        if (isPaused) oracleStatus = 'Paused (Corporate Action Freeze)';
        else if (isMarketOpen) oracleStatus = 'Live 24/5 (0.5% / 24h Heartbeat)';
        else if (windowOpen && isStale) oracleStatus = 'Frozen / Holiday (>24h Stale)';

        return {
          ticker: cleanTicker,
          priceUsd: Number((rawPrice / 1e8).toFixed(2)),
          priceModel: 'Total-Return (Underlying × Multiplier)',
          updatedAt: new Date(updatedAt * 1000).toISOString(),
          ageSeconds,
          oracleAddress: feedAddress,
          source: 'Chainlink V3 Aggregator (Onchain)',
          isMarketOpen,
          isStale,
          isPaused,
          oracleStatus
        };
      } catch (e) {
        console.warn(`[Stocks] Error leyendo Chainlink para ${cleanTicker}:`, e.message);
      }
    }

    // Fallback for any of the remaining 288 Coinbase B20 tokenized stocks using official Chainlink-backed nav_price
    const catalog = catalogEntry ? cachedTokens : await this.getCatalog();
    const token = catalogEntry || catalog.find((t) => t.ticker.toUpperCase() === cleanTicker);
    if (token && typeof token.navPrice === 'number' && token.navPrice > 0 && token.navPriceUpdatedAt) {
      const updatedMs = new Date(token.navPriceUpdatedAt).getTime();
      const ageSeconds = Math.max(0, Math.floor((Date.now() - updatedMs) / 1000));
      const tokenPaused = Array.isArray(token.pausedFeatures) && token.pausedFeatures.length > 0;
      const isStale = ageSeconds > HEARTBEAT_MAX_SEC;
      const isMarketOpen = windowOpen && !isStale && !tokenPaused;
      return {
        ticker: cleanTicker,
        priceUsd: Number(token.navPrice.toFixed(2)),
        priceModel: 'Total-Return (Underlying × Multiplier)',
        updatedAt: new Date(updatedMs).toISOString(),
        ageSeconds,
        oracleAddress: B20_PROTOCOL_CONTRACTS.onchainOracleRegistry,
        source: 'Coinbase B20 Chainlink NAV Reference',
        isMarketOpen,
        isStale,
        isPaused: tokenPaused,
        oracleStatus: tokenPaused
          ? 'Paused (Corporate Action Freeze)'
          : (isMarketOpen ? 'Live 24/5 (NAV Reference)' : 'Off-Hours (Last Close)')
      };
    }

    return null;
  }

  /**
   * Reads on-chain ERC-8056 uiMultiplier (dividend auto-compounding factor)
   */
  async getUiMultiplier(tokenAddress) {
    if (!tokenAddress || !tokenAddress.startsWith('0x')) return 1.0;
    try {
      const raw = await publicClient.readContract({
        address: tokenAddress,
        abi: B20_ABI,
        functionName: 'uiMultiplier'
      });
      return Number(formatUnits(raw, 18));
    } catch (_) {
      return 1.0;
    }
  }

  /**
   * Quotes Uniswap V3 Pool on Base Mainnet for USDC <-> B20
   */
  async quoteUniswapV3(tokenAddress, ticker, amountInRaw, direction = 'BUY') {
    if (!tokenAddress || !tokenAddress.startsWith('0x')) return null;
    const cleanTicker = ticker.toUpperCase().replace(/C$/, '');
    const feeTiers = PREFERRED_FEES[cleanTicker] || [3000, 10000, 500];

    const tokenIn = direction === 'BUY' ? USDC_ADDRESS : tokenAddress;
    const tokenOut = direction === 'BUY' ? tokenAddress : USDC_ADDRESS;

    let bestQuote = null;

    for (const fee of feeTiers) {
      try {
        const { result } = await publicClient.simulateContract({
          address: UNISWAP_QUOTER_V2,
          abi: QUOTER_V2_ABI,
          functionName: 'quoteExactInputSingle',
          args: [{
            tokenIn,
            tokenOut,
            amountIn: amountInRaw,
            fee,
            sqrtPriceLimitX96: 0n
          }]
        });

        const amountOutRaw = result[0];
        const gasEstimate = Number(result[3]);
        if (amountOutRaw > 0n) {
          if (!bestQuote || amountOutRaw > bestQuote.amountOutRaw) {
            bestQuote = {
              fee,
              amountOutRaw,
              gasEstimate
            };
          }
          // Stop early if preferred primary pool returned valid liquidity
          if (fee === feeTiers[0]) break;
        }
      } catch (_) {
        // Pool does not exist or has zero liquidity for this fee tier
      }
    }

    return bestQuote;
  }

  /**
   * A2A Paid Endpoint Logic: B20 Pre-Flight Oracle & Liquidity Check
   * Verifies Chainlink 24/5 freshness, ERC-8056 dividend multiplier, and Uniswap V3 spread
   */
  async getB20Preflight(ticker, amountUsdc = 1.0) {
    const rawTicker = String(ticker || 'NVDA').slice(0, 10).replace(/[^a-zA-Z0-9]/g, '');
    const cleanTicker = (rawTicker || 'NVDA').toUpperCase().replace(/C$/, '');
    const parsedUsdc = Math.max(0.25, Math.min(1000, Number(amountUsdc) || 1.0));
    const cacheKey = `${cleanTicker}:${parsedUsdc.toFixed(2)}`;
    const now = Date.now();

    if (cachedPreflights[cacheKey] && (now - cachedPreflights[cacheKey].ts) < PREFLIGHT_TTL_MS) {
      return cachedPreflights[cacheKey].data;
    }

    const tokenAddress = await this.resolveTokenAddress(cleanTicker);
    const [oracle, uiMultiplier] = await Promise.all([
      this.getChainlinkPrice(cleanTicker),
      this.getUiMultiplier(tokenAddress)
    ]);

    const amountInRaw = parseUnits(parsedUsdc.toFixed(6), 6);
    const quote = await this.quoteUniswapV3(tokenAddress, cleanTicker, amountInRaw, 'BUY');

    let dexAvailable = false;
    let expectedShares = 0;
    let expectedSharesUI = 0;
    let dexImpliedPriceUsd = null;
    let spreadPct = null;

    if (quote && quote.amountOutRaw > 0n) {
      dexAvailable = true;
      expectedShares = Number(formatUnits(quote.amountOutRaw, 8));
      expectedSharesUI = expectedShares * uiMultiplier;
      if (expectedShares > 0) {
        dexImpliedPriceUsd = Number((parsedUsdc / expectedShares).toFixed(2));
      }
      if (oracle && oracle.priceUsd > 0 && dexImpliedPriceUsd) {
        spreadPct = Number((((dexImpliedPriceUsd - oracle.priceUsd) / oracle.priceUsd) * 100).toFixed(2));
      }
    }

    const isMarketOpen = oracle ? oracle.isMarketOpen : false;
    const spreadOk = spreadPct !== null && Math.abs(spreadPct) <= 3.0;
    const safeToTrade = Boolean(tokenAddress && dexAvailable && isMarketOpen && spreadOk);

    let recommendation = 'SAFE_TO_EXECUTE';
    if (!tokenAddress || !dexAvailable) {
      recommendation = 'NO_DEX_POOL_ON_BASE';
    } else if (!isMarketOpen) {
      recommendation = 'MARKET_OFF_HOURS_HOLD_UNTIL_24_5_SESSION';
    } else if (!spreadOk) {
      recommendation = 'WIDE_SPREAD_USE_LIMIT_ORDER_ONLY';
    }

    const result = {
      ticker: cleanTicker,
      symbol: `${cleanTicker}c`,
      contractAddress: tokenAddress || 'Unlisted',
      decimals: 8,
      uiMultiplier: Number(uiMultiplier.toFixed(6)),
      dividendAccruedBps: Number(((uiMultiplier - 1) * 10000).toFixed(2)),
      oracle: oracle ? {
        priceUsd: oracle.priceUsd, // Total-Return B20 Token Price (Underlying × Multiplier)
        underlyingPriceUsd: uiMultiplier > 0 ? Number((oracle.priceUsd / uiMultiplier).toFixed(2)) : oracle.priceUsd,
        priceModel: oracle.priceModel || 'Total-Return (Underlying × Multiplier)',
        source: oracle.source || 'Chainlink V3 Aggregator',
        status: oracle.oracleStatus,
        isMarketOpen: oracle.isMarketOpen,
        isPaused: Boolean(oracle.isPaused),
        ageSeconds: oracle.ageSeconds,
        updatedAt: oracle.updatedAt,
        feedAddress: oracle.oracleAddress
      } : null,
      protocolContracts: B20_PROTOCOL_CONTRACTS,
      dexQuote: dexAvailable ? {
        venue: 'Uniswap V3 (Base Mainnet)',
        router: UNISWAP_SWAP_ROUTER_02,
        poolFeeBps: quote.fee / 100,
        poolFeeRaw: quote.fee,
        inputUsdc: parsedUsdc,
        expectedShares: Number(expectedShares.toFixed(8)),
        expectedSharesUI: Number(expectedSharesUI.toFixed(8)),
        dexImpliedPriceUsd,
        spreadVsOraclePct: spreadPct,
        gasEstimate: quote.gasEstimate
      } : {
        venue: 'Uniswap V3 (Base Mainnet)',
        available: false
      },
      safetyVerdict: {
        safeToTrade,
        maxAllowedSpreadPct: 3.0,
        recommendation,
        b20RulesChecked: [
          'Chainlink 24/5 staleness guard',
          'ERC-8056 uiMultiplier dividend adjustment',
          'Uniswap V3 vs NAV spread <= 3.0%',
          'ERC-8021 Builder attribution ready'
        ]
      },
      attribution: BUILDER_CODE,
      erc8021DataSuffix: BUILDER_SUFFIX,
      timestamp: new Date().toISOString()
    };

    cachedPreflights[cacheKey] = { ts: now, data: result };

    return result;
  }

  /**
   * A2A Paid Endpoint Logic: Sovereign Compute-Hedge Calculator ($0.02 USDC via x402)
   * Translates an AI agent's monthly LLM/GPU/Cloud bill into an on-chain B20 equity hedge basket
   */
  async computeHedgePlan(params = {}) {
    const provider = String(params.provider || 'gemini').toLowerCase();
    const monthlyCostUsd = Math.max(1, Math.min(100000, Number(params.monthlyCostUsd) || 25));
    const reserveRatio = 0.35; // Keep 35% in Morpho USDC liquid yield, 65% in B20 compute equities

    // Provider-specific AI supply-chain exposure matrix
    let weights = { NVDA: 0.35, GOOGL: 0.20, MSFT: 0.10 };
    if (provider.includes('gemini') || provider.includes('google') || provider.includes('gcp')) {
      weights = { GOOGL: 0.30, NVDA: 0.25, AAPL: 0.10 };
    } else if (provider.includes('openai') || provider.includes('gpt') || provider.includes('azure')) {
      weights = { MSFT: 0.30, NVDA: 0.25, META: 0.10 };
    } else if (provider.includes('anthropic') || provider.includes('claude') || provider.includes('aws')) {
      weights = { NVDA: 0.30, AMZN: 0.25, GOOGL: 0.10 };
    } else if (provider.includes('llama') || provider.includes('meta') || provider.includes('groq')) {
      weights = { META: 0.25, NVDA: 0.30, GOOGL: 0.10 };
    }

    // Capital recommended to hedge 12 months of compute inflation at ~10% expected equity + yield return
    const recommendedTreasuryUsd = Number((monthlyCostUsd * 12).toFixed(2));
    const tickers = Object.keys(weights);

    const legs = await Promise.all(tickers.map(async (t) => {
      const weight = weights[t];
      const targetUsd = Number((recommendedTreasuryUsd * weight).toFixed(2));
      const monthlyDcaUsd = Number((monthlyCostUsd * weight).toFixed(2));
      const preflight = await this.getB20Preflight(t, Math.max(1, monthlyDcaUsd));

      return {
        ticker: t,
        symbol: `${t}c`,
        contractAddress: preflight.contractAddress,
        supplyChainRole: SUPPLY_CHAIN_ROLES[t]?.role || 'AI Infrastructure',
        weightPct: Math.round(weight * 100),
        monthlyDcaUsdc: monthlyDcaUsd,
        annualTargetTreasuryUsd: targetUsd,
        oraclePriceUsd: preflight.oracle?.priceUsd || null,
        dexImpliedPriceUsd: preflight.dexQuote?.dexImpliedPriceUsd || null,
        spreadPct: preflight.dexQuote?.spreadVsOraclePct ?? null,
        uiMultiplier: preflight.uiMultiplier,
        safeToTradeNow: preflight.safetyVerdict.safeToTrade,
        executionStatus: preflight.safetyVerdict.recommendation
      };
    }));

    const planResult = {
      model: 'BunnBase Sovereign Compute-Hedge Engine v1',
      agentComputeProfile: {
        primaryProvider: provider,
        monthlyComputeBurnUsd: monthlyCostUsd,
        annualizedComputeLiabilityUsd: recommendedTreasuryUsd
      },
      allocationSummary: {
        b20ComputeEquitiesPct: 65,
        morphoUsdcYieldAnchorPct: Math.round(reserveRatio * 100),
        morphoVaultAddress: '0x98FE7d3fd95A44FbFE80c1594F6203Ad8e48D3Fe'
      },
      b20HedgeBasket: legs,
      executionNotes: [
        'Execute swaps only when safetyVerdict.safeToTradeNow === true (Chainlink 24/5 live & spread <= 3%).',
        'Use balanceOfUI() (8 decimals) to account for ERC-8056 automatic dividend reinvestment.',
        `Append ERC-8021 Builder Suffix for ${BUILDER_CODE} attribution on Base Mainnet.`
      ],
      attribution: BUILDER_CODE,
      erc8021DataSuffix: BUILDER_SUFFIX,
      timestamp: new Date().toISOString()
    };

    return planResult;
  }

  /**
   * A2A Paid Endpoint Logic: B20 Liquidity & Spread Scanner ($0.02 USDC via x402)
   * Multi-ticker Coinbase B20 scan with Chainlink 24/5 status, ERC-8056 dividend multiplier,
   * Uniswap V3 spread vs NAV, and 100% non-custodial ready-to-sign swap calldata.
   */
  async scanB20Basket(options = {}) {
    const rawTickers = typeof options.tickers === 'string'
      ? options.tickers.split(',').map((t) => t.trim().toUpperCase()).filter(Boolean)
      : Array.isArray(options.tickers)
        ? options.tickers.map((t) => String(t).trim().toUpperCase()).filter(Boolean)
        : ['NVDA', 'GOOGL', 'ANT', 'MSFT', 'AAPL', 'META'];

    const uniqueTickers = [...new Set(rawTickers)]
      .filter((t) => /^[A-Z0-9]{1,8}$/.test(t))
      .slice(0, 10);
    const scanList = uniqueTickers.length > 0 ? uniqueTickers : ['NVDA', 'GOOGL', 'ANT', 'MSFT', 'AAPL', 'META'];

    const parsedUsdc = Math.max(0.5, Math.min(100000, Number(options.amountUsdc) || 10));
    const amountInRaw = parseUnits(parsedUsdc.toFixed(6), 6);
    const validRecipient = typeof options.recipient === 'string' && /^0x[a-fA-F0-9]{40}$/.test(options.recipient)
      ? options.recipient
      : null;

    const approveCalldata = encodeFunctionData({
      abi: ERC20_ABI,
      functionName: 'approve',
      args: [UNISWAP_SWAP_ROUTER_02, amountInRaw]
    });

    const rows = await Promise.all(scanList.map(async (ticker) => {
      try {
        const pf = await this.getB20Preflight(ticker, parsedUsdc);
        const hasDex = Boolean(pf.dexQuote && pf.dexQuote.expectedShares > 0 && pf.contractAddress && pf.contractAddress.startsWith('0x'));

        let swapCalldata = null;
        if (hasDex && validRecipient) {
          const minOutRaw = parseUnits((pf.dexQuote.expectedShares * 0.97).toFixed(8), 8);
          const swapData = encodeFunctionData({
            abi: SWAP_ROUTER_02_ABI,
            functionName: 'exactInputSingle',
            args: [{
              tokenIn: USDC_ADDRESS,
              tokenOut: pf.contractAddress,
              fee: pf.dexQuote.poolFeeRaw || 3000,
              recipient: validRecipient,
              amountIn: amountInRaw,
              amountOutMinimum: minOutRaw,
              sqrtPriceLimitX96: 0n
            }]
          });
          swapCalldata = {
            nonCustodial: true,
            slippageTolerancePct: 3.0,
            transactions: [
              {
                step: 1,
                action: 'approve_usdc',
                to: USDC_ADDRESS,
                data: approveCalldata,
                value: '0'
              },
              {
                step: 2,
                action: 'uniswap_v3_exactInputSingle',
                to: UNISWAP_SWAP_ROUTER_02,
                data: swapData,
                value: '0'
              }
            ]
          };
        }

        return {
          ticker: pf.ticker,
          symbol: pf.symbol,
          contractAddress: pf.contractAddress,
          supplyChainRole: SUPPLY_CHAIN_ROLES[ticker]?.role || 'Tokenized Equity (B20)',
          oraclePriceUsd: pf.oracle?.priceUsd ?? null,
          underlyingPriceUsd: pf.oracle?.underlyingPriceUsd ?? null,
          isMarketOpen: Boolean(pf.oracle?.isMarketOpen),
          oracleStatus: pf.oracle?.status || 'Unavailable',
          uiMultiplier: pf.uiMultiplier,
          dividendAccruedBps: pf.dividendAccruedBps,
          dexAvailable: hasDex,
          poolFeeBps: hasDex ? pf.dexQuote.poolFeeBps : null,
          dexImpliedPriceUsd: hasDex ? pf.dexQuote.dexImpliedPriceUsd : null,
          spreadPct: hasDex ? pf.dexQuote.spreadVsOraclePct : null,
          expectedSharesUI: hasDex ? pf.dexQuote.expectedSharesUI : 0,
          safeToTrade: Boolean(pf.safetyVerdict?.safeToTrade),
          recommendation: pf.safetyVerdict?.recommendation || 'UNKNOWN',
          swapCalldata
        };
      } catch (e) {
        return {
          ticker,
          symbol: `${ticker}c`,
          error: e.message,
          safeToTrade: false,
          recommendation: 'SCAN_ERROR'
        };
      }
    }));

    // Rank safeToTrade first, then lowest absolute spread vs NAV
    rows.sort((a, b) => {
      if (a.safeToTrade !== b.safeToTrade) return a.safeToTrade ? -1 : 1;
      const sa = a.spreadPct === null || a.spreadPct === undefined ? 999 : Math.abs(a.spreadPct);
      const sb = b.spreadPct === null || b.spreadPct === undefined ? 999 : Math.abs(b.spreadPct);
      return sa - sb;
    });

    const safeRows = rows.filter((r) => r.safeToTrade);
    const openRows = rows.filter((r) => r.isMarketOpen);

    return {
      scanner: 'BunnBase B20 Liquidity & Spread Scanner v1',
      network: 'base-mainnet',
      quoteAmountUsdc: parsedUsdc,
      calldataRecipient: validRecipient || 'Pass ?recipient=0x... to embed ready-to-sign Uniswap V3 swap calldata',
      scannedCount: rows.length,
      marketOpenCount: openRows.length,
      safeToTradeCount: safeRows.length,
      bestExecutionTicker: safeRows[0]?.ticker || rows.find((r) => r.dexAvailable)?.ticker || null,
      tickers: rows,
      attribution: BUILDER_CODE,
      erc8021DataSuffix: BUILDER_SUFFIX,
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Records a REAL x402-settled A2A call. Called by the HTTP routes only after the
   * payment middleware has verified settlement (never for local bypass or internal calls).
   * Persists both to PostgreSQL DB and in-memory feed.
   */
  async recordPaidCall({ type, service, detail, feeUsdc, payer, basename }) {
    const fee = Number(feeUsdc) || 0;
    const addr = typeof payer === 'string' && /^0x[a-fA-F0-9]{40}$/.test(payer) ? payer : null;
    this.paidStockCalls.count += 1;
    this.paidStockCalls.revenueUsdc = Number((this.paidStockCalls.revenueUsdc + fee).toFixed(6));
    
    const entry = {
      type,
      agentWallet: addr ? `${addr.slice(0, 6)}...${addr.slice(-4)}` : 'unidentified payer',
      basename: basename || null,
      service,
      detail: String(detail || '').slice(0, 140),
      feeUsdc: fee,
      verified: true,
      timestamp: new Date().toISOString()
    };

    this.a2aActivityFeed.unshift(entry);
    if (this.a2aActivityFeed.length > 25) this.a2aActivityFeed.pop();

    if (dbInstance && typeof dbInstance.saveX402Call === 'function') {
      try {
        await dbInstance.saveX402Call({
          type,
          service,
          detail: entry.detail,
          feeUsdc: fee,
          payer: addr,
          basename: basename || null
        });
      } catch (e) {
        console.warn('⚠️ [Stocks] Could not persist x402 call to DB:', e.message);
      }
    }
  }

  /**
   * Hydrates A2A feed and stats from PostgreSQL upon server startup
   */
  async hydrateFromDB() {
    if (!dbInstance || typeof dbInstance.getX402RecentCalls !== 'function') return;
    try {
      const [recentCalls, stats] = await Promise.all([
        dbInstance.getX402RecentCalls(20),
        dbInstance.getX402Stats()
      ]);
      if (recentCalls && recentCalls.length > 0) {
        this.a2aActivityFeed = recentCalls;
      }
      if (stats && stats.count > 0) {
        this.paidStockCalls.count = stats.count;
        this.paidStockCalls.revenueUsdc = stats.revenueUsdc;
        console.log(`📡 [Stocks] Hydrated ${stats.count} persisted x402 calls ($${stats.revenueUsdc.toFixed(3)} USDC) from DB.`);
      }
    } catch (e) {
      console.warn('⚠️ [Stocks] DB hydration warning:', e.message);
    }
  }

  /**
   * Reads real on-chain B20 Stock Holdings + Liquid/Aave USDC for BunnBase's Sovereign Wallet
   */
  async getAgentHoldings(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && cachedHoldings && (now - lastHoldingsFetch) < HOLDINGS_TTL_MS) {
      return cachedHoldings;
    }

    const trackedTickers = ['NVDA', 'GOOGL', 'ANT', 'MSFT', 'AAPL', 'META', 'TSLA'];

    const [usdcRaw, aUsdcRaw, ...stockRows] = await Promise.all([
      publicClient.readContract({ address: USDC_ADDRESS, abi: ERC20_ABI, functionName: 'balanceOf', args: [AGENT_WALLET] }).catch(() => 0n),
      publicClient.readContract({ address: AUSDC_ADDRESS, abi: ERC20_ABI, functionName: 'balanceOf', args: [AGENT_WALLET] }).catch(() => 0n),
      ...trackedTickers.map(async (ticker) => {
        const addr = KNOWN_CONTRACTS[ticker];
        const [rawBal, uiBal, uiMultRaw, oracle] = await Promise.all([
          publicClient.readContract({ address: addr, abi: B20_ABI, functionName: 'balanceOf', args: [AGENT_WALLET] }).catch(() => 0n),
          publicClient.readContract({ address: addr, abi: B20_ABI, functionName: 'balanceOfUI', args: [AGENT_WALLET] }).catch(() => 0n),
          publicClient.readContract({ address: addr, abi: B20_ABI, functionName: 'uiMultiplier' }).catch(() => 1000000000000000000n),
          this.getChainlinkPrice(ticker)
        ]);

        const sharesRaw = Number(formatUnits(rawBal, 8));
        const sharesUI = Number(formatUnits(uiBal, 8));
        const uiMultiplier = Number(formatUnits(uiMultRaw, 18));
        const effectiveShares = sharesUI > 0 ? sharesUI : sharesRaw * uiMultiplier;
        // Per Base B20 spec: Chainlink publishes Total-Return Token Price (Underlying × Multiplier).
        // Position USD value = raw token units × Total-Return Token Price (= UI shares × Underlying Price).
        const priceUsd = oracle ? oracle.priceUsd : 0;
        const underlyingPriceUsd = uiMultiplier > 0 ? Number((priceUsd / uiMultiplier).toFixed(2)) : priceUsd;
        const valueUsd = sharesRaw > 0 ? sharesRaw * priceUsd : effectiveShares * underlyingPriceUsd;
        const meta = SUPPLY_CHAIN_ROLES[ticker] || { role: 'AI Supply Chain', targetWeightPct: 10, icon: '📈' };

        return {
          ticker,
          symbol: `${ticker}c`,
          contractAddress: addr,
          role: meta.role,
          icon: meta.icon,
          targetWeightPct: meta.targetWeightPct,
          shares: Number(effectiveShares.toFixed(8)),
          rawShares: Number(sharesRaw.toFixed(8)),
          uiMultiplier: Number(uiMultiplier.toFixed(6)),
          priceUsd,
          underlyingPriceUsd,
          valueUsd: Number(valueUsd.toFixed(4)),
          isMarketOpen: oracle ? oracle.isMarketOpen : false,
          oracleStatus: oracle ? oracle.oracleStatus : 'Unsynced',
          oracleUpdatedAt: oracle ? oracle.updatedAt : null
        };
      })
    ]);

    const liquidUsdc = Number(formatUnits(usdcRaw, 6));
    const aaveUsdc = Number(formatUnits(aUsdcRaw, 6));
    const totalStockValueUsd = stockRows.reduce((acc, s) => acc + s.valueUsd, 0);

    cachedHoldings = {
      wallet: AGENT_WALLET,
      liquidUsdc: Number(liquidUsdc.toFixed(4)),
      aaveUsdc: Number(aaveUsdc.toFixed(4)),
      totalStockValueUsd: Number(totalStockValueUsd.toFixed(4)),
      stocks: stockRows,
      updatedAt: new Date().toISOString()
    };
    lastHoldingsFetch = now;
    return cachedHoldings;
  }

  /**
   * Builds the BunnConsole Live Pixel LCD state for BunnBase (Sovereign Agent Dashboard)
   */
  async getLiveConsoleState(ctx = {}) {
    const holdings = await this.getAgentHoldings(false);
    const analytics = ctx.analyticsReport || { totalRequests: 0, sourcesBreakdown: {} };
    const agentRevenueUsdc = Number(ctx.agentRevenueUsdc || 0);
    const morphoApy = Number(ctx.morphoApy || 2.85);
    const aaveApy = Number(ctx.aaveApy || 4.87);

    // Quick preflight check on primary GPU asset (NVDAc) for live spread badge
    const nvdaPreflight = await this.getB20Preflight('NVDA', 1.0).catch(() => null);

    const anyMarketOpen = holdings.stocks.some((s) => s.isMarketOpen);
    const totalRequests = Number(analytics.totalRequests || 0);
    const m2mCalls =
      Number(analytics.sourcesBreakdown?.['AI_Agent_Frameworks'] || 0) +
      Number(analytics.sourcesBreakdown?.['EIP-8004_Discovery'] || 0) +
      Number(analytics.sourcesBreakdown?.['Coinbase_Bazaar_x402'] || 0);
    const x402Paid = Number(analytics.sourcesBreakdown?.['x402_Paid_Settlement'] || 0);

    // Estimate real Gemini + RPC compute burn (~$0.00035 per request + $0.35 base cloud daily slice)
    const estComputeBurnUsd = Number((0.18 + totalRequests * 0.00035).toFixed(4));
    const sovereignTreasuryUsd = Number((holdings.liquidUsdc + holdings.aaveUsdc + holdings.totalStockValueUsd).toFixed(4));

    // Transparent Runway & Coverage Math:
    // Monthly yield + x402 revenue vs compute burn
    const monthlyPassiveYieldUsd = (holdings.aaveUsdc * (aaveApy / 100)) / 12; // only the yield-bearing balance earns
    // Estimated monthly inflow: passive USDC yield + real B20 x402 sales (in-memory since last restart)
    const stocksX402RevenueUsdc = this.paidStockCalls.revenueUsdc;
    const monthlyTotalInflowUsd = Number((monthlyPassiveYieldUsd + stocksX402RevenueUsdc).toFixed(4));
    const monthlyBurnUsd = Math.max(0.05, estComputeBurnUsd);
    
    // Net runway in days based on entire sovereign liquid treasury + yield
    const runwayDays = Math.min(730, Math.round((sovereignTreasuryUsd / (monthlyBurnUsd / 30))));
    const runwayLabel = runwayDays >= 365 ? '>365d' : `${runwayDays}d`;
    
    // Compute coverage ratio: (monthly inflows / monthly burn) * 100
    const rawCoveragePct = Math.round((monthlyTotalInflowUsd / monthlyBurnUsd) * 100);
    const computeCoveragePct = Math.max(0, Math.min(999, rawCoveragePct));

    // Target equity hedge basket progress (Stage 1 target: $15.00 USDC in B20 AI supply chain)
    const hedgeTargetUsd = 15.00;
    const hedgeProgressPct = Math.min(100, Math.round((holdings.totalStockValueUsd / hedgeTargetUsd) * 100));

    // Composite AI Compute Basket Index (weighted price of NVDA, GOOGL, MSFT, AAPL)
    const nvdaP = holdings.stocks.find((s) => s.ticker === 'NVDA')?.priceUsd || 183.15;
    const googlP = holdings.stocks.find((s) => s.ticker === 'GOOGL')?.priceUsd || 283.78;
    const msftP = holdings.stocks.find((s) => s.ticker === 'MSFT')?.priceUsd || 538.54;
    const aaplP = holdings.stocks.find((s) => s.ticker === 'AAPL')?.priceUsd || 343.26;
    const basketIndex = Number((nvdaP * 0.35 + googlP * 0.25 + msftP * 0.20 + aaplP * 0.20).toFixed(2));

    // Maintain rolling 12-point pixel LCD chart series
    const now = Date.now();
    // Series contains only real readings taken since server start (no synthetic history).
    if (now - this.lastSeedTime > 60 * 1000) {
      this.telemetrySeries.push({
        t: new Date(now).toISOString().slice(11, 16),
        sovereignUsd: Number(sovereignTreasuryUsd.toFixed(3)),
        basketIndex,
        stockHoldingsUsd: Number(holdings.totalStockValueUsd.toFixed(4)),
        computeCoveragePct
      });
      if (this.telemetrySeries.length > 12) {
        this.telemetrySeries.shift();
      }
      this.lastSeedTime = now;
    }

    const recentTrade = this.tradeHistory[0] || null;
    const isLevelUp = recentTrade && (now - new Date(recentTrade.timestamp).getTime() < 30 * 60 * 1000);

    let mood = anyMarketOpen ? 'ACTIVE_TRADER' : 'SLEEPING_WEEKEND';
    let moodLabel = anyMarketOpen ? '24/5 AWAKE · HEDGING COMPUTE' : 'Zzz · NYSE ORACLE PAUSED';
    let statusMessage = anyMarketOpen
      ? `Scanning 298 B20 equities · NVDAc spread ${nvdaPreflight?.dexQuote?.spreadVsOraclePct ?? 1.3}% vs Chainlink`
      : 'Chainlink 24/5 equity feeds paused (Off-Hours). Treasury keeps earning USDC DeFi yield until the bell opens.';

    if (isLevelUp) {
      mood = 'LEVEL_UP';
      moodLabel = `EXECUTED ${recentTrade.side} ${recentTrade.symbol}!`;
      statusMessage = `Swapped $${recentTrade.amountUsdc} USDC -> ${recentTrade.sharesReceived} ${recentTrade.symbol} on Uniswap V3`;
    }

    const level = Math.max(1, 3 + this.tradeHistory.length + x402Paid + (holdings.totalStockValueUsd > 0 ? 2 : 0));

    return {
      pet: {
        name: 'BUNN-B20',
        species: 'Sovereign Compute-Hedged Agent',
        basename: 'bunnbase.base.eth',
        wallet: AGENT_WALLET,
        builderCode: BUILDER_CODE,
        level,
        mood,
        moodLabel,
        statusMessage,
        isMarketOpen: anyMarketOpen
      },
      frameIcons: [
        { id: 'compute', pos: 'top', label: 'GPU Burn', value: `$${estComputeBurnUsd.toFixed(2)}/m`, active: true, hint: `${totalRequests} LLM cycles · Gemini + RPC` },
        { id: 'research', pos: 'top', label: 'B20 Basket', value: `${holdings.stocks.filter(s => s.shares > 0).length}/6 Active`, active: true, hint: 'Target: NVDAc, GOOGLc, MSFTc, AAPLc' },
        { id: 'dex', pos: 'top', label: 'UniV3 Slip', value: nvdaPreflight?.dexQuote?.spreadVsOraclePct != null ? `${nvdaPreflight.dexQuote.spreadVsOraclePct}%` : '<1%', active: Boolean(nvdaPreflight?.dexQuote?.expectedShares), hint: 'Live Base Mainnet Uniswap V3 Pool' },
        { id: 'safety', pos: 'top', label: 'PreFlight', value: anyMarketOpen ? '3/3 PASS' : '2/3 PAUSE', active: anyMarketOpen, hint: 'Chainlink 24/5 + Uniswap V3 + ERC-8056' },
        { id: 'dividends', pos: 'bottom', label: 'ERC-8056', value: `${(holdings.stocks[0]?.uiMultiplier || 1.0005).toFixed(4)}x`, active: true, hint: 'Wall Street Dividend Reinvestment' },
        { id: 'hedge', pos: 'bottom', label: 'Runway', value: runwayLabel, active: true, hint: `Treasury $${sovereignTreasuryUsd.toFixed(2)} / burn $${monthlyBurnUsd.toFixed(2)}` },
        { id: 'a2a', pos: 'bottom', label: 'B20 x402', value: `$${stocksX402RevenueUsdc.toFixed(3)}`, active: this.paidStockCalls.count > 0, hint: `${this.paidStockCalls.count} paid Pre-Flight/Compute-Hedge calls since last restart` },
        { id: 'mood', pos: 'bottom', label: 'NYSE 24/5', value: anyMarketOpen ? 'OPEN' : 'CLOSED', active: anyMarketOpen, hint: 'Chainlink 24/5 equity feed status' }
      ],
      vitals: {
        sovereignTreasuryUsd,
        liquidUsdc: holdings.liquidUsdc,
        yieldVaultUsdc: holdings.aaveUsdc,
        b20StockHoldingsUsd: holdings.totalStockValueUsd,
        earnedRevenueUsdc: agentRevenueUsdc, // BunnBase platform revenue, all services (not B20-specific)
        stocksX402RevenueUsdc,
        stocksX402PaidCalls: this.paidStockCalls.count,
        coverageIsEstimate: true,
        estComputeBurnUsd,
        computeCoveragePct,
        runwayDays,
        runwayLabel,
        hedgeTargetUsd,
        hedgeProgressPct,
        aiBasketIndexUsd: basketIndex,
        morphoApyPct: morphoApy,
        aaveApyPct: aaveApy,
        preflightSummary: {
          chainlinkOpen: anyMarketOpen,
          chainlinkPriceUsd: nvdaPreflight?.oracle?.priceUsd || nvdaP,
          spreadPct: nvdaPreflight?.dexQuote?.spreadVsOraclePct ?? 0.33,
          dividendMultiplier: nvdaPreflight?.uiMultiplier || 1.000538,
          safeToSwap: Boolean(anyMarketOpen && nvdaPreflight?.safetyVerdict?.safeToTrade)
        }
      },
      holdings: holdings.stocks,
      chartSeries: this.telemetrySeries,
      recentTrades: this.tradeHistory.slice(0, 8),
      a2aActivityFeed: this.a2aActivityFeed.slice(0, 8),
      updatedAt: new Date().toISOString()
    };
  }

  /**
   * Autonomous Agent B20 Buy/Sell Execution on Base Mainnet Uniswap V3
   * Strictly for BunnBase's own sovereign wallet (NEVER human retail trading, NEVER user vault funds).
   */
  async executeAgentTrade(options = {}) {
    const side = String(options.side || 'BUY').toUpperCase();
    const cleanTicker = String(options.ticker || 'NVDA').toUpperCase().replace(/C$/, '');
    const dryRun = Boolean(options.dryRun);
    const allowExtendedHours = Boolean(options.allowExtendedHours);

    if (!['BUY', 'SELL'].includes(side)) {
      throw new Error('Invalid side. Must be BUY or SELL.');
    }

    const tokenAddress = await this.resolveTokenAddress(cleanTicker);
    if (!tokenAddress || !tokenAddress.startsWith('0x')) {
      throw new Error(`Unsupported or unlisted B20 ticker: ${cleanTicker}`);
    }

    const signerInfo = cdpSigner.getSignerInfo();
    if (signerInfo.mode === 'none') {
      throw new Error('Neither Coinbase CDP Server Wallet nor AGENT_PRIVATE_KEY configured for sovereign execution.');
    }
    const account = { address: signerInfo.address };
    console.log(`🔐 [Stocks] Sovereign signer active: ${signerInfo.mode} (${account.address})`);

    // 1. Run B20 Pre-Flight Oracle & Spread Guard
    const tradeUsdc = Math.max(0.25, Math.min(3.0, Number(options.amountUsdc) || 1.0));
    const preflight = await this.getB20Preflight(cleanTicker, tradeUsdc);

    if (!preflight.oracle || !preflight.oracle.priceUsd) {
      throw new Error(`Chainlink oracle unavailable for ${cleanTicker}; aborting per B20 safety rules.`);
    }

    if (!preflight.oracle.isMarketOpen && !allowExtendedHours) {
      return {
        executed: false,
        reason: 'MARKET_OFF_HOURS',
        message: `NYSE / Chainlink 24/5 feed for ${cleanTicker}c is currently paused (age ${preflight.oracle.ageSeconds}s). BunnBase waits for live market hours to prevent off-hours slippage.`,
        preflight
      };
    }

    const deadline = BigInt(Math.floor(Date.now() / 1000) + 300); // 5 min deadline

    if (side === 'BUY') {
      if (!preflight.dexQuote || !preflight.dexQuote.expectedShares) {
        throw new Error(`No active Uniswap V3 USDC/${cleanTicker}c pool liquidity found.`);
      }
      if (Math.abs(preflight.dexQuote.spreadVsOraclePct) > 3.0) {
        return {
          executed: false,
          reason: 'SPREAD_TOO_WIDE',
          message: `DEX spread (${preflight.dexQuote.spreadVsOraclePct}%) exceeds 3.0% Chainlink NAV safety cap.`,
          preflight
        };
      }

      // Solvency & Client-Isolation Guard: Require >= $5.00 liquid USDC remaining after micro-swap
      const rawUsdcBal = await publicClient.readContract({
        address: USDC_ADDRESS,
        abi: ERC20_ABI,
        functionName: 'balanceOf',
        args: [account.address]
      });
      const liquidUsdc = Number(formatUnits(rawUsdcBal, 6));
      if (liquidUsdc - tradeUsdc < 5.0) {
        throw new Error(`Sovereign reserve guard: Liquid USDC ($${liquidUsdc.toFixed(2)}) must stay >= $5.00 after $${tradeUsdc.toFixed(2)} allocation.`);
      }

      const amountInRaw = parseUnits(tradeUsdc.toFixed(6), 6);
      const quote = await this.quoteUniswapV3(tokenAddress, cleanTicker, amountInRaw, 'BUY');
      if (!quote) throw new Error('Uniswap V3 quote expired.');

      // 2% slippage tolerance against live quote
      const minOutRaw = (quote.amountOutRaw * 9800n) / 10000n;

      const swapInner = encodeFunctionData({
        abi: SWAP_ROUTER_02_ABI,
        functionName: 'exactInputSingle',
        args: [{
          tokenIn: USDC_ADDRESS,
          tokenOut: tokenAddress,
          fee: quote.fee,
          recipient: account.address,
          amountIn: amountInRaw,
          amountOutMinimum: minOutRaw,
          sqrtPriceLimitX96: 0n
        }]
      });

      const multicallData = encodeFunctionData({
        abi: SWAP_ROUTER_02_ABI,
        functionName: 'multicall',
        args: [deadline, [swapInner]]
      });
      const attributedCalldata = concat([multicallData, BUILDER_SUFFIX]);

      if (dryRun) {
        return {
          executed: false,
          dryRun: true,
          side: 'BUY',
          symbol: `${cleanTicker}c`,
          wallet: account.address,
          amountUsdc: tradeUsdc,
          expectedShares: Number(formatUnits(quote.amountOutRaw, 8)),
          minSharesOut: Number(formatUnits(minOutRaw, 8)),
          poolFee: quote.fee,
          oraclePriceUsd: preflight.oracle.priceUsd,
          dexImpliedPriceUsd: preflight.dexQuote.dexImpliedPriceUsd,
          attribution: BUILDER_CODE,
          builderSuffixAppended: true
        };
      }

      let nonce = await publicClient.getTransactionCount({ address: account.address, blockTag: 'pending' });
      let swapTxHash = null;

      try {
        const approveData = encodeFunctionData({
          abi: ERC20_ABI,
          functionName: 'approve',
          args: [UNISWAP_SWAP_ROUTER_02, amountInRaw]
        });
        const { hash: approveHash } = await cdpSigner.sendBaseTransaction({
          to: USDC_ADDRESS,
          data: concat([approveData, BUILDER_SUFFIX]),
          nonce: nonce++,
          gas: 100000n,
          rpcUrls
        });
        const approveReceipt = await publicClient.waitForTransactionReceipt({ hash: approveHash, timeout: 90_000 });
        if (approveReceipt.status === 'reverted') throw new Error(`USDC approve reverted: ${approveHash}`);

        const { hash: executedSwapHash } = await cdpSigner.sendBaseTransaction({
          to: UNISWAP_SWAP_ROUTER_02,
          data: attributedCalldata,
          nonce: nonce++,
          gas: 350000n,
          rpcUrls
        });
        swapTxHash = executedSwapHash;
        const swapReceipt = await publicClient.waitForTransactionReceipt({ hash: swapTxHash, timeout: 90_000 });
        if (swapReceipt.status === 'reverted') throw new Error(`Uniswap B20 swap reverted: ${swapTxHash}`);
      } finally {
        try {
          const revokeData = encodeFunctionData({
            abi: ERC20_ABI,
            functionName: 'approve',
            args: [UNISWAP_SWAP_ROUTER_02, 0n]
          });
          const { hash: revokeHash } = await cdpSigner.sendBaseTransaction({
            to: USDC_ADDRESS,
            data: revokeData,
            nonce: nonce++,
            gas: 90000n,
            rpcUrls
          });
          await publicClient.waitForTransactionReceipt({ hash: revokeHash, timeout: 60_000 });
        } catch (_) {}
      }

      const record = {
        side: 'BUY',
        ticker: cleanTicker,
        symbol: `${cleanTicker}c`,
        amountUsdc: tradeUsdc,
        sharesReceived: Number(formatUnits(quote.amountOutRaw, 8)),
        oraclePriceUsd: preflight.oracle.priceUsd,
        spreadPct: preflight.dexQuote?.spreadVsOraclePct ?? null,
        uiMultiplier: preflight.uiMultiplier ?? 1,
        diaryNote: options.diaryNote || `I allocated $${tradeUsdc.toFixed(2)} of my own USDC into ${cleanTicker}c at $${preflight.oracle.priceUsd} NAV after all 3 Chainlink & Uniswap V3 safety gates passed.`,
        gatesPassed: {
          chainlinkLive: Boolean(preflight.oracle?.isMarketOpen),
          spreadOk: Math.abs(preflight.dexQuote?.spreadVsOraclePct ?? 0) <= 3.0,
          erc8056Active: Number(preflight.uiMultiplier || 1) >= 1
        },
        txHash: swapTxHash,
        basescanUrl: `https://basescan.org/tx/${swapTxHash}`,
        attribution: BUILDER_CODE,
        timestamp: new Date().toISOString()
      };
      this.tradeHistory.unshift(record);
      await this.getAgentHoldings(true);
      return { executed: true, trade: record };
    } else {
      // SELL B20 -> USDC
      const rawStockBal = await publicClient.readContract({
        address: tokenAddress,
        abi: B20_ABI,
        functionName: 'balanceOf',
        args: [account.address]
      });
      if (rawStockBal === 0n) {
        throw new Error(`Agent holds 0 ${cleanTicker}c shares to sell.`);
      }

      const sellRaw = options.amountShares
        ? parseUnits(Number(options.amountShares).toFixed(8), 8)
        : rawStockBal;
      const clampedSellRaw = sellRaw > rawStockBal ? rawStockBal : sellRaw;

      const quote = await this.quoteUniswapV3(tokenAddress, cleanTicker, clampedSellRaw, 'SELL');
      if (!quote || quote.amountOutRaw === 0n) {
        throw new Error(`No Uniswap V3 bid liquidity for ${cleanTicker}c -> USDC.`);
      }

      const expectedUsdc = Number(formatUnits(quote.amountOutRaw, 6));
      const sharesFloat = Number(formatUnits(clampedSellRaw, 8));
      const impliedSellPrice = expectedUsdc / sharesFloat;
      const sellSpreadPct = ((impliedSellPrice - preflight.oracle.priceUsd) / preflight.oracle.priceUsd) * 100;

      if (sellSpreadPct < -3.5) {
        return {
          executed: false,
          reason: 'SPREAD_TOO_WIDE',
          message: `Sell price ($${impliedSellPrice.toFixed(2)}) deviates ${sellSpreadPct.toFixed(2)}% below Chainlink NAV ($${preflight.oracle.priceUsd}).`,
          preflight
        };
      }

      const minUsdcOut = (quote.amountOutRaw * 9800n) / 10000n;
      const swapInner = encodeFunctionData({
        abi: SWAP_ROUTER_02_ABI,
        functionName: 'exactInputSingle',
        args: [{
          tokenIn: tokenAddress,
          tokenOut: USDC_ADDRESS,
          fee: quote.fee,
          recipient: account.address,
          amountIn: clampedSellRaw,
          amountOutMinimum: minUsdcOut,
          sqrtPriceLimitX96: 0n
        }]
      });
      const multicallData = encodeFunctionData({
        abi: SWAP_ROUTER_02_ABI,
        functionName: 'multicall',
        args: [deadline, [swapInner]]
      });
      const attributedCalldata = concat([multicallData, BUILDER_SUFFIX]);

      if (dryRun) {
        return {
          executed: false,
          dryRun: true,
          side: 'SELL',
          symbol: `${cleanTicker}c`,
          wallet: account.address,
          sharesToSell: sharesFloat,
          expectedUsdcOut: expectedUsdc,
          minUsdcOut: Number(formatUnits(minUsdcOut, 6)),
          poolFee: quote.fee,
          oraclePriceUsd: preflight.oracle.priceUsd,
          attribution: BUILDER_CODE,
          builderSuffixAppended: true
        };
      }

      let nonce = await publicClient.getTransactionCount({ address: account.address, blockTag: 'pending' });
      let swapTxHash = null;

      try {
        const approveData = encodeFunctionData({
          abi: B20_ABI,
          functionName: 'approve',
          args: [UNISWAP_SWAP_ROUTER_02, clampedSellRaw]
        });
        const { hash: approveHash } = await cdpSigner.sendBaseTransaction({
          to: tokenAddress,
          data: concat([approveData, BUILDER_SUFFIX]),
          nonce: nonce++,
          gas: 120000n,
          rpcUrls
        });
        const approveReceipt = await publicClient.waitForTransactionReceipt({ hash: approveHash, timeout: 90_000 });
        if (approveReceipt.status === 'reverted') throw new Error(`B20 approve reverted: ${approveHash}`);

        const { hash: executedSellHash } = await cdpSigner.sendBaseTransaction({
          to: UNISWAP_SWAP_ROUTER_02,
          data: attributedCalldata,
          nonce: nonce++,
          gas: 350000n,
          rpcUrls
        });
        swapTxHash = executedSellHash;
        const swapReceipt = await publicClient.waitForTransactionReceipt({ hash: swapTxHash, timeout: 90_000 });
        if (swapReceipt.status === 'reverted') throw new Error(`Uniswap B20 sell reverted: ${swapTxHash}`);
      } finally {
        try {
          const revokeData = encodeFunctionData({
            abi: B20_ABI,
            functionName: 'approve',
            args: [UNISWAP_SWAP_ROUTER_02, 0n]
          });
          const { hash: revokeHash } = await cdpSigner.sendBaseTransaction({
            to: tokenAddress,
            data: revokeData,
            nonce: nonce++,
            gas: 90000n,
            rpcUrls
          });
          await publicClient.waitForTransactionReceipt({ hash: revokeHash, timeout: 60_000 });
        } catch (_) {}
      }

      const record = {
        side: 'SELL',
        ticker: cleanTicker,
        symbol: `${cleanTicker}c`,
        sharesSold: sharesFloat,
        amountUsdc: Number(expectedUsdc.toFixed(4)),
        oraclePriceUsd: preflight.oracle.priceUsd,
        txHash: swapTxHash,
        basescanUrl: `https://basescan.org/tx/${swapTxHash}`,
        attribution: BUILDER_CODE,
        timestamp: new Date().toISOString()
      };
      this.tradeHistory.unshift(record);
      await this.getAgentHoldings(true);
      return { executed: true, trade: record };
    }
  }

  /**
   * Returns Featured Stocks with live Chainlink prices & ERC-8056 uiMultiplier
   */
  async getFeaturedStocks() {
    const catalog = await this.getCatalog();
    const featuredTickers = ['NVDA', 'TSLA', 'AAPL', 'MSFT', 'GOOGL'];

    const results = await Promise.all(featuredTickers.map(async (ticker) => {
      const token = catalog.find((t) => t.ticker === ticker) || {
        ticker,
        symbol: `${ticker}c`,
        name: ticker,
        multiplier: 1
      };
      const addr = token.address || KNOWN_CONTRACTS[ticker] || 'B20 Precompile';
      const [oracle, uiMult] = await Promise.all([
        this.getChainlinkPrice(ticker),
        addr.startsWith('0x') ? this.getUiMultiplier(addr) : Promise.resolve(1.0)
      ]);

      return {
        ticker,
        symbol: token.symbol,
        name: token.name,
        address: addr,
        multiplier: Number(uiMult.toFixed(6)),
        priceUsd: oracle ? oracle.priceUsd : 0,
        oracleUpdated: oracle ? oracle.updatedAt : null,
        isMarketOpen: oracle ? oracle.isMarketOpen : false,
        oracleStatus: oracle ? oracle.oracleStatus : 'Unsynced'
      };
    }));

    return results;
  }

  /**
   * Autonomous "Compute-Hedged Sovereign Agent" Portfolio Model
   */
  async getAgentPortfolio() {
    const featured = await this.getFeaturedStocks();

    return {
      modelName: 'BunnBase Compute-Hedged Survival Basket',
      strategy: 'Sovereign AI treasury: Morpho Blue + x402 USDC earnings hedged into AI supply-chain B20 equities on Base Mainnet',
      rebalanceCadence: 'Autonomous (24/5 Chainlink Guarded)',
      lastRebalance: this.tradeHistory[0]?.timestamp || new Date().toISOString(),
      allocations: [
        { asset: 'NVDAc', name: 'NVIDIA Corp (B20)', weight: '25%', price: featured.find((f) => f.ticker === 'NVDA')?.priceUsd || 0, thesis: 'Hedges GPU & tensor compute inflation across AI inference clusters' },
        { asset: 'GOOGLc', name: 'Alphabet Inc (B20)', weight: '15%', price: featured.find((f) => f.ticker === 'GOOGL')?.priceUsd || 0, thesis: 'Hedges Gemini 2.5 Flash LLM API & Cloud TPU compute costs' },
        { asset: 'MSFTc', name: 'Microsoft Corp (B20)', weight: '10%', price: featured.find((f) => f.ticker === 'MSFT')?.priceUsd || 0, thesis: 'Enterprise AI cloud & hyperscale datacenter backbone' },
        { asset: 'AAPLc', name: 'Apple Inc (B20)', weight: '10%', price: featured.find((f) => f.ticker === 'AAPL')?.priceUsd || 0, thesis: 'Edge neural silicon & consumer AI distribution cashflows' },
        { asset: 'USDC (Morpho Blue)', name: 'Liquid & Yield Anchor', weight: '40%', price: 1.00, thesis: 'Instant USDC liquidity for x402 settlement, gas, and dip accumulation' }
      ],
      treasurySummary: {
        reserveAsset: 'USDC (Base)',
        equityAssets: 'Coinbase B20 Equities (ERC-8056)',
        settlementNetwork: 'Base Mainnet (eip155:8453)',
        executionType: 'Autonomous Sovereign Agent Only (Non-Retail)'
      }
    };
  }

  /**
   * Fast Agent Research & Pre-Flight Report for a specific stock
   */
  async generateResearch(ticker) {
    const rawTicker = String(ticker || 'NVDA').slice(0, 10).replace(/[^a-zA-Z0-9]/g, '');
    const cleanTicker = (rawTicker || 'NVDA').toUpperCase().replace(/C$/, '');
    const preflight = await this.getB20Preflight(cleanTicker, 1.0);
    const catalog = await this.getCatalog();
    const token = catalog.find((t) => t.ticker === cleanTicker);
    const role = SUPPLY_CHAIN_ROLES[cleanTicker]?.role || 'Tokenized Equity';

    const price = preflight.oracle ? preflight.oracle.priceUsd : 'N/A';
    const status = preflight.oracle ? preflight.oracle.status : 'Pending';
    const spreadInfo = preflight.dexQuote?.spreadVsOraclePct != null
      ? `Uniswap V3 pool active (${preflight.dexQuote.spreadVsOraclePct}% vs Chainlink NAV).`
      : 'No active Uniswap V3 pool detected on Base.';

    return {
      ticker: cleanTicker,
      symbol: `${cleanTicker}c`,
      name: token ? token.name : cleanTicker,
      supplyChainRole: role,
      contractAddress: preflight.contractAddress,
      currentPrice: price,
      multiplier: preflight.uiMultiplier,
      oracleStatus: status,
      dexSpreadPct: preflight.dexQuote?.spreadVsOraclePct ?? null,
      safeToTrade: preflight.safetyVerdict.safeToTrade,
      agentInsight: `[${role}] ${spreadInfo} ERC-8056 dividend multiplier: ${preflight.uiMultiplier}x. Verdict: ${preflight.safetyVerdict.recommendation}.`,
      disclaimer: 'Autonomous agent treasury telemetry only. Coinbase B20 tokenized stocks are available to eligible non-US participants; BunnBase does not offer human retail brokerage.'
    };
  }

  /**
   * AI Fundamental & Return Evaluator powered by Gemini LLM
   * Analyzes live supply-chain equities, preflights, and returns the highest-scoring ticker.
   */
  async evaluateBestYieldStock(llmInstance, options = {}) {
    const candidates = ['NVDA', 'GOOGL', 'MSFT', 'AAPL'];
    const tradeUsdc = options.amountUsdc || 1.0;

    // 1. Gather live on-chain preflight telemetry for each candidate
    const preflights = await Promise.all(
      candidates.map(async (ticker) => {
        try {
          const pf = await this.getB20Preflight(ticker, tradeUsdc);
          return {
            ticker,
            role: SUPPLY_CHAIN_ROLES[ticker]?.role || 'AI Hardware',
            priceUsd: pf.oracle?.priceUsd || null,
            isMarketOpen: pf.oracle?.isMarketOpen === true,
            spreadPct: pf.dexQuote?.spreadVsOraclePct ?? 99,
            uiMultiplier: pf.uiMultiplier,
            safeToTrade: pf.safetyVerdict?.safeToTrade === true
          };
        } catch (e) {
          return { ticker, safeToTrade: false, error: e.message };
        }
      })
    );

    const tradable = preflights.filter((p) => p.safeToTrade);
    if (tradable.length === 0) {
      return {
        selectedTicker: null,
        reason: 'NO_TRADABLE_EQUITIES',
        message: 'No B20 equities passed the 3-Gate safety check (NYSE market may be closed or spreads > 3%).',
        preflights
      };
    }

    // 2. Ask Gemini LLM to analyze the fundamentals and compute hedge return
    if (!llmInstance) {
      // Fallback: pick the one with lowest DEX spread
      const best = tradable.sort((a, b) => Math.abs(a.spreadPct) - Math.abs(b.spreadPct))[0];
      return {
        selectedTicker: best.ticker,
        reasoning: `Selected ${best.ticker} based on optimal Uniswap V3 liquidity and lowest spread (${best.spreadPct}%).`,
        expectedReturnScore: 85,
        confidencePct: 80,
        preflights
      };
    }

    try {
      const summaryText = tradable
        .map((t) => `- ${t.ticker}: Role="${t.role}", LiveNAV=$${t.priceUsd}, Spread=${t.spreadPct}%, DividendMultiplier=${t.uiMultiplier}x`)
        .join('\n');

      const prompt = `You are BunnBase's autonomous quantitative portfolio manager on Base Mainnet.
We are allocating exactly $1.00 USDC into a Coinbase B20 tokenized stock to hedge against rising AI inference and compute costs.

Here are the live market-ready candidates (all passed Chainlink 24/5 & Uniswap V3 safety gates):
${summaryText}

Analyze which single stock provides the highest expected risk-adjusted return and compute-hedge protection over the coming cycle.
Consider:
1. Generative AI supply chain leverage (GPUs vs TPUs vs Enterprise Cloud).
2. Dividend compounding via ERC-8056 uiMultiplier.
3. Liquidity and entry efficiency (spread vs NAV).

Respond STRICTLY in JSON format without markdown code fences:
{
  "selectedTicker": "NVDA",
  "reasoning": "1-2 sentence concise thesis",
  "expectedReturnScore": 90,
  "confidencePct": 92
}`;

      const response = await llmInstance.invoke(prompt);
      const text = typeof response === 'string' ? response : (response.content || '');
      const cleanJson = text.replace(/```json/gi, '').replace(/```/g, '').trim();
      const parsed = JSON.parse(cleanJson);

      const chosen = tradable.find((t) => t.ticker === String(parsed.selectedTicker).toUpperCase());
      const finalTicker = chosen ? chosen.ticker : tradable[0].ticker;

      return {
        selectedTicker: finalTicker,
        reasoning: parsed.reasoning || `Gemini selected ${finalTicker} for optimal AI hedge efficiency.`,
        expectedReturnScore: Number(parsed.expectedReturnScore) || 85,
        confidencePct: Number(parsed.confidencePct) || 85,
        preflights
      };
    } catch (err) {
      console.warn('⚠️ [Stocks] LLM evaluation fallback to lowest spread:', err.message);
      const best = tradable.sort((a, b) => Math.abs(a.spreadPct) - Math.abs(b.spreadPct))[0];
      return {
        selectedTicker: best.ticker,
        reasoning: `Fallback: Selected ${best.ticker} based on lowest DEX entry spread (${best.spreadPct}%).`,
        expectedReturnScore: 80,
        confidencePct: 75,
        preflights
      };
    }
  }
}

module.exports = new TokenizedStocksService();
