/// <reference types="vite/client" />

declare const __APP_VERSION__: string;
declare const __APP_BUILD_TIME__: string;

interface RuntimeConfig {
  apiBase: string;
  basePath: string;
  idleTimeoutMinutes: number;
  telemetryEnabled: boolean;
}

interface Window {
  __APP_CONFIG__?: Partial<RuntimeConfig>;
}
