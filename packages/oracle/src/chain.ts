// The minimum the oracle needs from a Solana cluster. RpcChain talks to a real validator (localnet, devnet);
// tests plug in an in-process LiteSVM chain with a controllable clock.
import { Connection, Keypair, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";

setDefaultAutoSelectFamilyAttemptTimeout(2500);

export interface Chain {
  /** Sign and send one transaction; resolves to its signature once confirmed, rejects with program logs on failure. */
  send(ixs: TransactionInstruction[], signers: Keypair[]): Promise<string>;
  getAccountData(address: PublicKey): Promise<Buffer | null>;
  /** The cluster's clock (unix seconds), which is what the program checks windows against. */
  now(): Promise<number>;
  /** Send a fully signed transaction (free play: the player and the sponsor already signed). */
  sendSigned(tx: Transaction): Promise<string>;
  blockhash(): Promise<string>;
}

export class ChainError extends Error {
  logs: string[];
  constructor(message: string, logs: string[] = []) {
    super(message);
    this.logs = logs;
  }
  /** Anchor error name from the logs, e.g. "StakingClosed". */
  get code(): string | null {
    for (const l of this.logs) { const m = /Error Code: (\w+)/.exec(l); if (m) return m[1]; }
    return null;
  }
}

export class RpcChain implements Chain {
  readonly connection: Connection;
  constructor(connection: Connection) { this.connection = connection; }
  static fromUrl(url: string) { return new RpcChain(new Connection(url, "confirmed")); }

  async send(ixs: TransactionInstruction[], signers: Keypair[]): Promise<string> {
    const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(...ixs);
    tx.sign(...signers);
    return this.sendTx(tx, blockhash, lastValidBlockHeight);
  }

  async blockhash() { return (await this.connection.getLatestBlockhash("confirmed")).blockhash; }

  async sendSigned(tx: Transaction): Promise<string> {
    const { lastValidBlockHeight } = await this.connection.getLatestBlockhash("confirmed");
    return this.sendTx(tx, tx.recentBlockhash!, lastValidBlockHeight);
  }

  private async sendTx(tx: Transaction, blockhash: string, lastValidBlockHeight: number): Promise<string> {
    let sig: string;
    try {
      sig = await this.connection.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed" });
    } catch (e: any) {
      throw new ChainError(e?.message ?? String(e), e?.logs ?? e?.transactionLogs ?? []);
    }
    const res = await this.connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
    if (res.value.err) {
      const t = await this.connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      throw new ChainError(`transaction failed: ${JSON.stringify(res.value.err)}`, t?.meta?.logMessages ?? []);
    }
    return sig;
  }

  async getAccountData(address: PublicKey): Promise<Buffer | null> {
    const a = await this.connection.getAccountInfo(address, "confirmed");
    return a ? Buffer.from(a.data) : null;
  }

  async now(): Promise<number> {
    const slot = await this.connection.getSlot("confirmed");
    const t = await this.connection.getBlockTime(slot);
    return t ?? Math.floor(Date.now() / 1000);
  }
}
