import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { SocksClient } from 'socks';
import type { ProxyProtocol } from '../shared/types';

export interface UpstreamProxy {
  protocol: ProxyProtocol;
  host: string;
  port: number;
  username?: string | null;
  password?: string | null;
}

export interface LocalProxyTunnel {
  port: number;
  url: string;
  close: () => Promise<void>;
}

function buildBasicAuthHeader(username?: string | null, password?: string | null): string | null {
  if (!username) return null;
  const token = Buffer.from(`${username}:${password ?? ''}`).toString('base64');
  return `Basic ${token}`;
}

function formatHostPort(host: string, port: number): string {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]:${port}` : `${host}:${port}`;
}

async function openUpstreamSocket(
  upstream: UpstreamProxy,
  targetHost: string,
  targetPort: number
): Promise<net.Socket> {
  if (upstream.protocol === 'socks5') {
    const { socket } = await SocksClient.createConnection({
      proxy: {
        host: upstream.host,
        port: upstream.port,
        type: 5,
        userId: upstream.username || undefined,
        password: upstream.password || undefined,
      },
      command: 'connect',
      destination: {
        host: targetHost,
        port: targetPort,
      },
      timeout: 15000,
    });
    return socket;
  }

  // HTTP / HTTPS upstream proxy via CONNECT tunnel (bracket IPv6 literals)
  return new Promise((resolve, reject) => {
    const authHeader = buildBasicAuthHeader(upstream.username, upstream.password);
    const reqFn = upstream.protocol === 'https' ? https.request : http.request;
    const hostPort = formatHostPort(targetHost, targetPort);
    const req = reqFn({
      host: upstream.host,
      port: upstream.port,
      method: 'CONNECT',
      path: hostPort,
      headers: {
        Host: hostPort,
        ...(authHeader ? { 'Proxy-Authorization': authHeader } : {}),
      },
      timeout: 15000,
    });

    req.on('connect', (res, socket) => {
      if (res.statusCode === 200) {
        resolve(socket);
      } else {
        socket.destroy();
        reject(new Error(`Upstream CONNECT failed with status ${res.statusCode}`));
      }
    });

    req.on('timeout', () => {
      req.destroy(new Error('Upstream CONNECT timeout'));
    });

    req.on('error', reject);
    req.end();
  });
}

export function startLocalProxyTunnel(upstream: UpstreamProxy): Promise<LocalProxyTunnel> {
  return new Promise((resolve, reject) => {
    const sockets = new Set<net.Socket>();
    const server = http.createServer((clientReq, clientRes) => {
      // Plain HTTP proxy requests
      if (!clientReq.url) {
        clientRes.writeHead(400).end('Bad Request');
        return;
      }

      if (upstream.protocol === 'socks5') {
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(clientReq.url);
        } catch {
          clientRes.writeHead(400).end('Invalid URL');
          return;
        }
        const targetHost = parsedUrl.hostname;
        const targetPort = Number(parsedUrl.port || 80);

        openUpstreamSocket(upstream, targetHost, targetPort)
          .then((upSocket) => {
            sockets.add(upSocket);
            upSocket.on('close', () => sockets.delete(upSocket));

            const pathAndQuery = `${parsedUrl.pathname}${parsedUrl.search}`;
            const headersLines: string[] = [];
            for (const [k, v] of Object.entries(clientReq.headers)) {
              const lk = k.toLowerCase();
              if (!v || lk === 'proxy-connection' || lk === 'connection') continue;
              headersLines.push(`${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
            }
            const rawReq =
              `${clientReq.method} ${pathAndQuery} HTTP/1.1\r\n` +
              headersLines.join('\r\n') +
              '\r\nConnection: close\r\n\r\n';
            const clientSock = clientRes.socket;
            if (!clientSock || clientSock.destroyed) {
              upSocket.destroy();
              return;
            }
            let piped = false;
            upSocket.on('error', () => {
              if (!piped && !clientRes.headersSent) {
                clientRes.writeHead(502).end('Bad Gateway');
              } else {
                clientSock.destroy();
              }
            });
            upSocket.write(rawReq);
            piped = true;
            clientReq.pipe(upSocket);
            upSocket.pipe(clientSock);
          })
          .catch(() => {
            if (!clientRes.headersSent) clientRes.writeHead(502).end('Proxy Upstream Error');
          });
        return;
      }

      // HTTP / HTTPS upstream forwarding
      const authHeader = buildBasicAuthHeader(upstream.username, upstream.password);
      const headers: http.OutgoingHttpHeaders = { ...clientReq.headers };
      if (authHeader) {
        headers['proxy-authorization'] = authHeader;
      }

      const reqFn = upstream.protocol === 'https' ? https.request : http.request;
      const proxyReq = reqFn(
        {
          host: upstream.host,
          port: upstream.port,
          method: clientReq.method,
          path: clientReq.url,
          headers,
          timeout: 15000,
        },
        (proxyRes) => {
          clientRes.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
          proxyRes.pipe(clientRes);
        }
      );

      proxyReq.on('timeout', () => {
        proxyReq.destroy(new Error('Upstream proxy request timeout'));
      });

      proxyReq.on('error', () => {
        if (!clientRes.headersSent) clientRes.writeHead(502).end('Upstream Proxy Error');
      });

      clientReq.pipe(proxyReq);
    });

    // HTTPS CONNECT tunneling (supports IPv4, hostnames, and IPv6 literals like [2001:db8::1]:443)
    server.on('connect', (req, clientSocket, head) => {
      // Attach error handler immediately to prevent unhandled ECONNRESET crashing the runner
      clientSocket.on('error', () => {
        if (!clientSocket.destroyed) clientSocket.destroy();
      });

      const rawUrl = req.url || '';
      const lastColon = rawUrl.lastIndexOf(':');
      const rawHost = lastColon > 0 ? rawUrl.slice(0, lastColon) : rawUrl;
      const targetHost = rawHost.startsWith('[') && rawHost.endsWith(']')
        ? rawHost.slice(1, -1)
        : rawHost;
      const targetPort = Number(lastColon > 0 ? rawUrl.slice(lastColon + 1) : 443) || 443;

      openUpstreamSocket(upstream, targetHost, targetPort)
        .then((upSocket) => {
          if (clientSocket.destroyed) {
            upSocket.destroy();
            return;
          }
          sockets.add(upSocket);
          sockets.add(clientSocket as net.Socket);
          const cleanup = () => {
            sockets.delete(upSocket);
            sockets.delete(clientSocket as net.Socket);
          };
          upSocket.on('close', cleanup);
          clientSocket.on('close', cleanup);

          clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          if (head && head.length > 0) {
            upSocket.write(head);
          }
          upSocket.pipe(clientSocket);
          clientSocket.pipe(upSocket);

          upSocket.on('error', () => clientSocket.destroy());
          clientSocket.on('error', () => upSocket.destroy());
        })
        .catch(() => {
          if (!clientSocket.destroyed) {
            clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
            clientSocket.destroy();
          }
        });
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind local proxy tunnel'));
        return;
      }
      resolve({
        port: addr.port,
        url: `http://127.0.0.1:${addr.port}`,
        close: () =>
          new Promise<void>((res) => {
            for (const s of sockets) s.destroy();
            sockets.clear();
            server.close(() => res());
          }),
      });
    });
  });
}
