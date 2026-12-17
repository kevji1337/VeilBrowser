import type { CreateProxyInput, ProxyProtocol, ProxyRotationMode } from '../shared/types';

export function parseProxyLine(
  rawLine: string,
  defaultProtocol: ProxyProtocol = 'http',
  defaultRotation: ProxyRotationMode = 'sticky'
): CreateProxyInput | null {
  const line = rawLine.trim();
  if (!line || line.startsWith('#')) return null;

  // Format 1: proto://[user:pass@]host:port
  if (/^(https?|socks5h?):\/\//i.test(line)) {
    try {
      const normalized = line.replace(/^socks5h:\/\//i, 'socks5://');
      const u = new URL(normalized);
      const proto = u.protocol.replace(':', '').toLowerCase() as ProxyProtocol;
      const port = Number(u.port);
      if (!u.hostname || !port || Number.isNaN(port)) return null;
      return {
        name: `${u.hostname}:${port}`,
        protocol: proto === 'https' ? 'https' : proto === 'socks5' ? 'socks5' : 'http',
        host: u.hostname,
        port,
        username: u.username ? decodeURIComponent(u.username) : null,
        password: u.password ? decodeURIComponent(u.password) : null,
        rotationMode: defaultRotation,
      };
    } catch {
      return null;
    }
  }

  // Format 2: user:pass@host:port (only when the part after the LAST '@' is host:port)
  const lastAt = line.lastIndexOf('@');
  if (lastAt > 0) {
    const authPart = line.slice(0, lastAt);
    const hostPart = line.slice(lastAt + 1);
    const hostPieces = hostPart.split(':');
    if (hostPieces.length === 2) {
      const [host, portStr] = hostPieces;
      const port = Number(portStr);
      if (host && port && !Number.isNaN(port) && /^\d+$/.test(portStr)) {
        const colonIdx = authPart.indexOf(':');
        return {
          name: `${host}:${port}`,
          protocol: defaultProtocol,
          host,
          port,
          username: colonIdx >= 0 ? authPart.slice(0, colonIdx) : authPart,
          password: colonIdx >= 0 ? authPart.slice(colonIdx + 1) : null,
          rotationMode: defaultRotation,
        };
      }
    }
  }

  // Format 3: host:port:user:pass or host:port
  const parts = line.split(':');
  if (parts.length === 2 || parts.length >= 4) {
    const host = parts[0].trim();
    const port = Number(parts[1]);
    if (!host || !port || Number.isNaN(port)) return null;
    const username = parts.length >= 4 ? parts[2] : null;
    const password = parts.length >= 4 ? parts.slice(3).join(':') : null;
    return {
      name: `${host}:${port}`,
      protocol: defaultProtocol,
      host,
      port,
      username,
      password,
      rotationMode: defaultRotation,
    };
  }

  return null;
}

export function parseProxyBulkText(
  text: string,
  defaultProtocol: ProxyProtocol = 'http',
  defaultRotation: ProxyRotationMode = 'sticky'
): { parsed: CreateProxyInput[]; failedLines: string[] } {
  const parsed: CreateProxyInput[] = [];
  const failedLines: string[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const item = parseProxyLine(trimmed, defaultProtocol, defaultRotation);
    if (item) {
      parsed.push(item);
    } else {
      failedLines.push(trimmed);
    }
  }

  return { parsed, failedLines };
}
