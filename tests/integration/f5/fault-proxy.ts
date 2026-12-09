// A minimal TCP fault proxy for failure-injection tests (F5-06): latency, refused connections and
// cut connections between a pool and PostgreSQL. Same fault model as Toxiproxy's `latency` toxic
// and proxy disable (see docs/coordination/source-research/F05/F5-06-fault-injection); written here
// because a few lines of `node:net` avoid a Docker-only dependency in tests.
import type { AddressInfo, Socket } from 'node:net';
import { createConnection, createServer } from 'node:net';

export class FaultProxy {
  private readonly server = createServer((client) => {
    this.accept(client);
  });
  private readonly sockets = new Set<Socket>();
  /** Delay added to every chunk sent to the database. */
  latencyMs = 0;
  /** When false, new connections are closed at once (database unreachable). */
  enabled = true;

  constructor(
    private readonly upstreamHost: string,
    private readonly upstreamPort: number,
  ) {}

  async start(): Promise<number> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return (this.server.address() as AddressInfo).port;
  }

  /** Cut every open connection (network partition / database restart). */
  cutAll(): void {
    for (const s of this.sockets) s.destroy();
    this.sockets.clear();
  }

  async stop(): Promise<void> {
    this.cutAll();
    await new Promise<void>((resolve) =>
      this.server.close(() => {
        resolve();
      }),
    );
  }

  private accept(client: Socket): void {
    if (!this.enabled) {
      client.destroy();
      return;
    }
    const upstream = createConnection(this.upstreamPort, this.upstreamHost);
    this.sockets.add(client);
    this.sockets.add(upstream);
    // Keep chunk order: each chunk waits for the previous one plus the latency.
    let chain = Promise.resolve();
    client.on('data', (chunk) => {
      const delay = this.latencyMs;
      chain = chain.then(
        () =>
          new Promise<void>((resolve) => {
            setTimeout(() => {
              if (!upstream.destroyed) upstream.write(chunk);
              resolve();
            }, delay);
          }),
      );
    });
    upstream.on('data', (chunk) => {
      if (!client.destroyed) client.write(chunk);
    });
    const close = () => {
      client.destroy();
      upstream.destroy();
      this.sockets.delete(client);
      this.sockets.delete(upstream);
    };
    client.on('close', close);
    upstream.on('close', close);
    client.on('error', close);
    upstream.on('error', close);
  }
}

/** The same connection string, pointed at the proxy. */
export function viaProxy(connectionString: string, port: number): string {
  const url = new URL(connectionString);
  url.hostname = '127.0.0.1';
  url.port = String(port);
  return url.toString();
}
