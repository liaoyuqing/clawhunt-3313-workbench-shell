import { describe, expect, it } from 'vitest';
import { apiUrl, DEFAULT_CONFIG, resolveConfig } from './config';

describe('resolveConfig', () => {
  it('keeps a complete whitelist payload', () => {
    const config = resolveConfig({
      apiBase: 'https://api.example.com',
      basePath: '/app',
      idleTimeoutMinutes: 45,
      telemetryEnabled: true,
    });
    expect(config).toEqual({
      apiBase: 'https://api.example.com',
      basePath: '/app',
      idleTimeoutMinutes: 45,
      telemetryEnabled: true,
    });
  });

  it('falls back to defaults for missing or hostile values', () => {
    const config = resolveConfig({
      apiBase: 'javascript:alert(1)',
      basePath: '../../etc/passwd',
      idleTimeoutMinutes: 'soon',
      telemetryEnabled: 'yes',
    });
    expect(config.apiBase).toBe('');
    expect(config.basePath).toBe('/');
    expect(config.idleTimeoutMinutes).toBe(DEFAULT_CONFIG.idleTimeoutMinutes);
    expect(config.telemetryEnabled).toBe(false);
  });

  it('accepts the string forms emitted by shell variables', () => {
    const config = resolveConfig({
      apiBase: 'https://api.example.com/v1',
      basePath: '/',
      idleTimeoutMinutes: '60',
      telemetryEnabled: 'true',
    });
    expect(config.idleTimeoutMinutes).toBe(60);
    expect(config.telemetryEnabled).toBe(true);
  });

  it('builds absolute API urls', () => {
    const config = resolveConfig({ apiBase: 'https://api.example.com', basePath: '/' });
    expect(apiUrl(config, 'health')).toBe('https://api.example.com/health');
    expect(apiUrl(config, '/health')).toBe('https://api.example.com/health');
  });
});
