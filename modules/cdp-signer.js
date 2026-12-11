'use strict';

/**
 * BunnBase Sovereign CDP Server Wallet Signer (Phase 2 Security)
 * Routes Base Mainnet transactions through Coinbase CDP Server Wallet (TEE/MPC)
 * enforced by CDP Policy Engine (strict contract allowlist + ETH value cap).
 * Falls back to local AGENT_PRIVATE_KEY only if CDP v2 credentials are absent.
 */

const { createWalletClient, http, fallback } = require('viem');
const { base } = require('viem/chains');
const { privateKeyToAccount } = require('viem/accounts');

const AGENT_WALLET = process.env.AGENT_ADDRESS || '0xcDd5CB6ab2b9c5f3D2Bae896CE516b65010C1f4E';

let _cdpClient = null;
function getCdpClient() {
  if (_cdpClient) return _cdpClient;
  const hasCdp = Boolean(
    process.env.CDP_API_KEY_ID &&
    process.env.CDP_API_KEY_SECRET &&
    process.env.CDP_WALLET_SECRET
  );
  if (!hasCdp) return null;

  try {
    const { CdpClient } = require('@coinbase/cdp-sdk');
    _cdpClient = new CdpClient();
    return _cdpClient;
  } catch (err) {
    console.warn('⚠️ [CdpSigner] Failed to initialize CdpClient:', err.message);
    return null;
  }
}

function getLocalWalletClient(rpcUrls) {
  if (!process.env.AGENT_PRIVATE_KEY) {
    throw new Error('Neither CDP Server Wallet credentials nor AGENT_PRIVATE_KEY are configured.');
  }
  const pKey = process.env.AGENT_PRIVATE_KEY.startsWith('0x')
    ? process.env.AGENT_PRIVATE_KEY
    : `0x${process.env.AGENT_PRIVATE_KEY}`;
  const account = privateKeyToAccount(pKey);
  const walletClient = createWalletClient({
    chain: base,
    transport: fallback((rpcUrls || ['https://mainnet.base.org']).map((url) => http(url))),
    account
  });
  return { account, walletClient };
}

/**
 * Returns signer mode and address.
 */
function getSignerInfo() {
  const cdp = getCdpClient();
  if (cdp) {
    return { mode: 'cdp-policy-engine', address: AGENT_WALLET };
  }
  if (process.env.AGENT_PRIVATE_KEY) {
    const pKey = process.env.AGENT_PRIVATE_KEY.startsWith('0x')
      ? process.env.AGENT_PRIVATE_KEY
      : `0x${process.env.AGENT_PRIVATE_KEY}`;
    const account = privateKeyToAccount(pKey);
    return { mode: 'local-private-key', address: account.address };
  }
  return { mode: 'none', address: AGENT_WALLET };
}

/**
 * Sends a transaction on Base Mainnet via CDP Server Wallet (Policy Engine enforced)
 * or falls back to local viem walletClient if CDP is not configured.
 */
async function sendBaseTransaction({ to, data, value = 0n, gas, nonce, rpcUrls }) {
  const cdp = getCdpClient();
  if (cdp) {
    const txPayload = {
      to,
      data,
      value: BigInt(value || 0n)
    };
    if (gas) txPayload.gas = BigInt(gas);
    const { transactionHash } = await cdp.evm.sendTransaction({
      address: AGENT_WALLET,
      network: 'base',
      transaction: txPayload
    });
    return { hash: transactionHash, mode: 'cdp-policy-engine' };
  }

  const { account, walletClient } = getLocalWalletClient(rpcUrls);
  const txParams = {
    to,
    data,
    value: BigInt(value || 0n),
    account
  };
  if (gas) txParams.gas = BigInt(gas);
  if (nonce !== undefined) txParams.nonce = nonce;
  const hash = await walletClient.sendTransaction(txParams);
  return { hash, mode: 'local-private-key' };
}

module.exports = {
  AGENT_WALLET,
  getCdpClient,
  getSignerInfo,
  sendBaseTransaction
};
