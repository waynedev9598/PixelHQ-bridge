import { EventEmitter } from 'events';
import { config } from './config.js';
import { logger } from './logger.js';

export interface TunnelInfo {
  httpUrl: string;
  wsUrl: string;
}

/**
 * Manages a localtunnel-based public internet tunnel.
 *
 * Exposes the local WebSocket server publicly while the existing
 * token-based auth continues to gate all client connections.
 * No sensitive data ever leaves the bridge — only activity
 * metadata (already privacy-stripped) is broadcast.
 */
export class TunnelManager extends EventEmitter {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private tunnel: any = null;
  private _publicUrl: string | null = null;

  get publicUrl(): string | null {
    return this._publicUrl;
  }

  get isActive(): boolean {
    return this._publicUrl !== null;
  }

  async start(): Promise<TunnelInfo> {
    if (this.tunnel) {
      throw new Error('Tunnel is already active');
    }

    // Dynamic import so the package is optional at install time
    // (users who never use --public don't need it loaded)
    let lt: (opts: { port: number }) => Promise<{
      url: string;
      close(): void;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      on(event: string, cb: (...args: any[]) => void): void;
    }>;
    try {
      const mod = await import('localtunnel');
      lt = (mod.default ?? mod) as typeof lt;
    } catch {
      throw new Error(
        'localtunnel package not found.\n' +
        '  Install it with:  npm install localtunnel\n' +
        '  Then restart the bridge with the --public flag.'
      );
    }

    logger.verbose('Tunnel', `Opening tunnel to port ${config.wsPort}...`);
    const tunnel = await lt({ port: config.wsPort });
    this.tunnel = tunnel;

    const httpUrl = tunnel.url as string;
    // Convert https:// → wss:// for WebSocket clients
    const wsUrl = httpUrl.replace(/^https?:\/\//, 'wss://');
    this._publicUrl = wsUrl;

    tunnel.on('close', () => {
      this._publicUrl = null;
      this.tunnel = null;
      this.emit('closed');
      logger.info('◌ Public tunnel closed');
    });

    tunnel.on('error', (err: Error) => {
      logger.error('Tunnel', `Error: ${err.message}`);
      this.emit('error', err);
    });

    logger.verbose('Tunnel', `HTTP URL: ${httpUrl}`);
    logger.verbose('Tunnel', `WS URL:   ${wsUrl}`);

    return { httpUrl, wsUrl };
  }

  async stop(): Promise<void> {
    if (this.tunnel) {
      this.tunnel.close();
      this.tunnel = null;
      this._publicUrl = null;
    }
  }
}
