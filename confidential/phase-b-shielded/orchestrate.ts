/**
 * Phase B -- unlink deposit -> purchase via a Stellar Private Payments (SPP) shielded pool.
 *
 * Real SDK wiring against `stellar-private-payments` (prebuilt WASM, in-browser proving). Flow:
 *   1. depositor A SHIELDS USDC into the pool (public deposit from A's address);
 *   2. A privately TRANSFERS the notes to a FRESH identity B's privacy keys -- this edge lives inside
 *      the pool, so there is no on-chain A->B link;
 *   3. B UNSHIELDS to its own fresh address;
 *   4. B buys the Darwin basket from that address (shares land on B, untied to A).
 * Observers see "A deposited into the pool" and "B bought a basket" with nothing linking them.
 *
 * BLOCKER on testnet: `env.contractConfig.pools` must include a USDC pool (the public SPP testnet ships
 * XLM/EURC pools only). Everything else is wired to the real API. Browser-targeted (in-browser proving),
 * matching Darwin's web app; the prover + circuits assets are served via `proverWorkerUrl`/`circuitsBaseUrl`.
 */
import { Client } from "stellar-private-payments";
import type {
  WalletSigner,
  ContractConfigInput,
  CircuitLockInput,
  PrivatePool,
} from "stellar-private-payments";

export interface SppEnv {
  rpcUrl: string;
  networkPassphrase: string;
  contractConfig: ContractConfigInput; // deployments.json shape; MUST include a USDC pool
  circuitsBaseUrl: string; // base URL serving the circuit artifacts
  circuitLock: CircuitLockInput; // circuits.json fingerprints from the deployment
  proverWorkerUrl: string; // URL of the SPP prover web worker
  storageWorkerUrl?: string; // URL of the storage worker (OPFS)
  bootnodeUrl?: string;
  usdcPoolContract: string; // the USDC pool contract id within contractConfig.pools
}

/** Build and sync an SPP client from a deployment config + prover/circuits URLs. */
export async function buildClient(env: SppEnv): Promise<Client> {
  const client = await Client.new({
    rpcUrl: env.rpcUrl,
    contractConfig: env.contractConfig,
    circuitsBaseUrl: env.circuitsBaseUrl,
    circuitLock: env.circuitLock,
    proverWorkerUrl: env.proverWorkerUrl,
    storageWorkerUrl: env.storageWorkerUrl,
    bootnodeUrl: env.bootnodeUrl,
  });
  await client.sync();
  return client;
}

export interface ShieldedBuyParams {
  env: SppEnv;
  usdcAmount: bigint; // stroops
  depositor: { address: string; signer: WalletSigner }; // A: funds the shield
  fresh: { address: string; signer: WalletSigner }; // B: fresh, unlinkable identity (minimally funded for fees)
  basket: { symbol: string; vault: string };
  /** Darwin's normal basket buy, executed from the fresh account B. */
  buy: (
    buyerAddress: string,
    buyerSigner: WalletSigner,
    vault: string,
    amountUsdc: bigint,
  ) => Promise<{ hash: string }>;
}

/** A shields -> private transfer to B's keys -> B unshields -> B buys. Returns B + tx hashes. */
export async function shieldedBuy(
  p: ShieldedBuyParams,
): Promise<{ fresh: string; hash: string; shieldHashes: string[]; withdrawHashes: string[] }> {
  const { env } = p;
  const client = await buildClient(env);

  // A: shield USDC into the pool
  const a = await client.account(
    { networkPassphrase: env.networkPassphrase, userAddress: p.depositor.address },
    p.depositor.signer,
  );
  if (!(await a.isRegistered())) await a.registerPublicKeys();
  const aPool: PrivatePool = await a.pool({ poolContract: env.usdcPoolContract });
  const shield = await aPool.deposit(p.usdcAmount);

  // B: fresh identity; register its privacy keys so A can transfer notes to them
  const b = await client.account(
    { networkPassphrase: env.networkPassphrase, userAddress: p.fresh.address },
    p.fresh.signer,
  );
  if (!(await b.isRegistered())) await b.registerPublicKeys();
  const bKeys = await b.privacyKeys();

  // A -> B private transfer INSIDE the pool (the unlink: no on-chain A->B edge)
  await aPool.transferToKeys(bKeys.notePublicKey, bKeys.encryptionPublicKey, p.usdcAmount);
  await client.sync();

  // B unshields to its own address, then buys the basket from there
  const bPool: PrivatePool = await b.pool({ poolContract: env.usdcPoolContract });
  const withdraw = await bPool.withdraw(p.usdcAmount, p.fresh.address);
  const { hash } = await p.buy(p.fresh.address, p.fresh.signer, p.basket.vault, p.usdcAmount);

  return { fresh: p.fresh.address, hash, shieldHashes: shield.hashes, withdrawHashes: withdraw.hashes };
}
