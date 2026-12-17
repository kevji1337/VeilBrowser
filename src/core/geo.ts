import http from 'node:http';
import https from 'node:https';
import { ProxyAgent, request as undiciRequest } from 'undici';
import { SocksProxyAgent } from 'socks-proxy-agent';
import type { DatabaseSync } from 'node:sqlite';
import type { GeoInfo, GeoPolicy } from '../shared/types';
import type { UpstreamProxy } from './proxy-tunnel';

const COUNTRY_TO_LOCALE: Record<string, string> = {
  US: 'en-US',
  GB: 'en-GB',
  CA: 'en-CA',
  AU: 'en-AU',
  DE: 'de-DE',
  FR: 'fr-FR',
  ES: 'es-ES',
  IT: 'it-IT',
  NL: 'nl-NL',
  PL: 'pl-PL',
  RU: 'ru-RU',
  UA: 'uk-UA',
  KZ: 'ru-KZ',
  BR: 'pt-BR',
  PT: 'pt-PT',
  TR: 'tr-TR',
  JP: 'ja-JP',
  KR: 'ko-KR',
  CN: 'zh-CN',
  SG: 'en-SG',
  IN: 'en-IN',
  MX: 'es-MX',
  SE: 'sv-SE',
  NO: 'nb-NO',
  FI: 'fi-FI',
  CH: 'de-CH',
  AT: 'de-AT',
  CZ: 'cs-CZ',
  RO: 'ro-RO',
  ID: 'id-ID',
  VN: 'vi-VN',
  TH: 'th-TH',
  AE: 'ar-AE',
};

export function countryToLocale(countryCode?: string | null): string {
  if (!countryCode) return 'en-US';
  return COUNTRY_TO_LOCALE[countryCode.toUpperCase()] || 'en-US';
}

export function buildProxyUrl(proxy: UpstreamProxy): string {
  const auth =
    proxy.username
      ? `${encodeURIComponent(proxy.username)}:${encodeURIComponent(proxy.password ?? '')}@`
      : '';
  return `${proxy.protocol}://${auth}${proxy.host}:${proxy.port}`;
}

async function fetchJsonViaProxy(url: string, proxy: UpstreamProxy, timeoutMs = 12000): Promise<any> {
  const proxyUrl = buildProxyUrl(proxy);

  if (proxy.protocol === 'socks5') {
    const agent = new SocksProxyAgent(proxyUrl, { timeout: timeoutMs });
    return new Promise((resolve, reject) => {
      const mod = url.startsWith('https://') ? https : http;
      const req = mod.get(url, { agent, timeout: timeoutMs }, (res) => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch (e) {
            reject(e);
          }
        });
      });
      req.on('timeout', () => req.destroy(new Error('Proxy request timeout')));
      req.on('error', reject);
    });
  }

  const dispatcher = new ProxyAgent(proxyUrl);
  try {
    const { statusCode, body } = await undiciRequest(url, {
      dispatcher,
      headersTimeout: timeoutMs,
      bodyTimeout: timeoutMs,
    });
    if (statusCode < 200 || statusCode >= 300) {
      throw new Error(`HTTP ${statusCode}`);
    }
    return await body.json();
  } finally {
    await dispatcher.close();
  }
}

export async function checkProxyAndGeo(
  proxy: UpstreamProxy,
  db?: DatabaseSync
): Promise<{ ok: boolean; latencyMs: number; geo?: GeoInfo; error?: string }> {
  const started = Date.now();
  try {
    // Primary: ipwho.is (HTTPS, free, includes timezone, lat/lon, country_code)
    let data: any;
    try {
      data = await fetchJsonViaProxy('https://ipwho.is/', proxy, 12000);
      if (data && data.success === false) {
        throw new Error(data.message || 'ipwho.is failed');
      }
    } catch {
      // HTTPS fallback: ipapi.co (no plaintext HTTP leakage)
      const fallback = await fetchJsonViaProxy('https://ipapi.co/json/', proxy, 12000);
      if (!fallback || fallback.error) {
        throw new Error(fallback?.reason || 'Geo lookup failed');
      }
      data = {
        ip: fallback.ip,
        country_code: fallback.country_code,
        region: fallback.region,
        city: fallback.city,
        latitude: fallback.latitude,
        longitude: fallback.longitude,
        timezone: { id: fallback.timezone },
      };
    }

    const latencyMs = Date.now() - started;
    const country = String(data.country_code || 'US').toUpperCase();
    const geo: GeoInfo = {
      ip: String(data.ip),
      country,
      region: data.region || undefined,
      city: data.city || undefined,
      lat: typeof data.latitude === 'number' ? data.latitude : undefined,
      lon: typeof data.longitude === 'number' ? data.longitude : undefined,
      timezone: data.timezone?.id || 'UTC',
      locale: countryToLocale(country),
      resolvedAt: Date.now(),
    };

    if (db) {
      db.prepare(
        `INSERT INTO geo_cache (ip, country, region, city, lat, lon, timezone, locale, resolved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(ip) DO UPDATE SET
           country=excluded.country, region=excluded.region, city=excluded.city,
           lat=excluded.lat, lon=excluded.lon, timezone=excluded.timezone,
           locale=excluded.locale, resolved_at=excluded.resolved_at`
      ).run(
        geo.ip,
        geo.country,
        geo.region ?? null,
        geo.city ?? null,
        geo.lat ?? null,
        geo.lon ?? null,
        geo.timezone,
        geo.locale,
        geo.resolvedAt
      );
    }

    return { ok: true, latencyMs, geo };
  } catch (err: any) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: err?.message || String(err),
    };
  }
}

export function enforceGeoPolicy(
  policy: GeoPolicy,
  savedGeo: GeoInfo | null,
  savedCountry: string | null,
  liveGeo: GeoInfo
): GeoInfo {
  if (policy === 'strict_country' && savedCountry && liveGeo.country !== savedCountry) {
    const err: any = new Error(
      `Смена страны прокси: профиль привязан к ${savedCountry}, а прокси выдал ${liveGeo.country} (${liveGeo.ip}). Измени политику гео или смени прокси.`
    );
    err.code = 'GEO_COUNTRY_MISMATCH';
    throw err;
  }

  if (policy === 'pinned' && savedGeo) {
    return {
      ...savedGeo,
      ip: liveGeo.ip,
      // Keep timezone aligned with actual exit IP to prevent IP-vs-Intl timezone mismatch
      timezone: liveGeo.timezone || savedGeo.timezone,
      resolvedAt: Date.now(),
    };
  }

  return liveGeo;
}
