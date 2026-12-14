export interface RuntimeConfig {
  apiBase: string;
  basePath: string;
  idleTimeoutMinutes: number;
  telemetryEnabled: boolean;
}

export const DEFAULT_CONFIG: RuntimeConfig = {
  apiBase: '',
  basePath: '/',
  idleTimeoutMinutes: 30,
  telemetryEnabled: false,
};

function isHttpUrl(value: string): boolean {
  return /^https?:\/\/[A-Za-z0-9.-]+(:[0-9]+)?(\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*)?$/.test(value);
}

function normalizeBasePath(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_CONFIG.basePath;
  if (value === '/') return '/';
  if (/^\/[A-Za-z0-9_-]+$/.test(value)) return value;
  return DEFAULT_CONFIG.basePath;
}

function normalizeIdleTimeout(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1440) return DEFAULT_CONFIG.idleTimeoutMinutes;
  return Math.trunc(parsed);
}

/**
 * Accepts the object written by the container entrypoint (window.__APP_CONFIG__)
 * and returns a fully validated configuration. Never throws: a broken or absent
 * config.js degrades to defaults instead of a blank page.
 */
export function resolveConfig(raw: unknown): RuntimeConfig {
  const input = (raw ?? {}) as Partial<Record<keyof RuntimeConfig, unknown>>;
  const apiBase = typeof input.apiBase === 'string' && isHttpUrl(input.apiBase) ? input.apiBase : '';
  return {
    apiBase,
    basePath: normalizeBasePath(input.basePath),
    idleTimeoutMinutes: normalizeIdleTimeout(input.idleTimeoutMinutes),
    telemetryEnabled: input.telemetryEnabled === true || input.telemetryEnabled === 'true',
  };
}

export function readRuntimeConfig(): RuntimeConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_CONFIG };
  return resolveConfig(window.__APP_CONFIG__);
}

export function apiUrl(config: RuntimeConfig, path: string): string {
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${config.apiBase}${suffix}`;
}
