import type {
  HlsConfig,
  Loader,
  LoaderCallbacks,
  LoaderConfiguration,
  LoaderContext,
  LoaderStats,
} from 'hls.js';
import { isCapacitorNative } from '../shared/platform';
import {
  encodeCollapsCdnUrl,
  isCollapsCdnUrl,
  restoreCollapsLogicalUrl,
} from '../shared/constants';

interface StreamProxyNativePlugin {
  getBaseUrl(): Promise<{ baseUrl?: string }>;
}

let cachedProxyBaseUrl: string | null = null;
let proxyBaseUrlPromise: Promise<string | null> | null = null;

function getStreamProxyPlugin(): Promise<StreamProxyNativePlugin | null> {
  if (!isCapacitorNative()) return Promise.resolve(null);
  const existing = (window as any)?.Capacitor?.Plugins?.StreamProxy;
  if (existing && typeof existing.getBaseUrl === 'function') {
    return Promise.resolve(existing as StreamProxyNativePlugin);
  }
  return import('@capacitor/core')
    .then(({ registerPlugin }) => registerPlugin<StreamProxyNativePlugin>('StreamProxy'))
    .catch(() => null);
}

/**
 * Returns the loopback HTTP stream proxy base URL on Android (e.g. `http://127.0.0.1:41234`),
 * or `null` on Desktop/Web.
 */
export async function getAndroidStreamProxyBaseUrl(): Promise<string | null> {
  if (!isCapacitorNative()) return null;
  if (cachedProxyBaseUrl) return cachedProxyBaseUrl;
  if (!proxyBaseUrlPromise) {
    proxyBaseUrlPromise = getStreamProxyPlugin()
      .then((plugin) => (plugin ? plugin.getBaseUrl() : null))
      .then((res) => {
        const base = typeof res?.baseUrl === 'string' ? res.baseUrl.trim().replace(/\/+$/, '') : '';
        if (base) {
          cachedProxyBaseUrl = base;
          return base;
        }
        proxyBaseUrlPromise = null;
        return null;
      })
      .catch(() => {
        proxyBaseUrlPromise = null;
        return null;
      });
  }
  return proxyBaseUrlPromise;
}

export function resetAndroidStreamProxyCacheForTesting(): void {
  cachedProxyBaseUrl = null;
  proxyBaseUrlPromise = null;
}

export function wrapStreamUrlForAndroidProxy(
  url: string,
  proxyBaseUrl: string | null,
  activeMirror?: string,
  isCollaps?: boolean
): string {
  if (!url || !proxyBaseUrl) return url;
  if (!/^https?:\/\//i.test(url)) return url;
  const cleanBase = proxyBaseUrl.replace(/\/+$/, '');
  if (url.startsWith(`${cleanBase}/proxy`)) return url;
  const mirrorParam = activeMirror ? `&mirror=${encodeURIComponent(activeMirror)}` : '';
  const collapsParam = isCollaps || isCollapsCdnUrl(url) ? '&collaps=1' : '';
  return `${cleanBase}/proxy?url=${encodeURIComponent(url)}${mirrorParam}${collapsParam}`;
}

/**
 * Wraps hls.js default loader on Desktop to encode Collaps CDN requests via `/x-en-x/`
 * and restore logical `responseURL`s so relative `.ts` segment resolution stays intact.
 */
export function createCollapsSafeHlsLoader(
  BaseLoader: new (config: HlsConfig) => Loader<LoaderContext>,
  isCollapsStream: boolean
): new (config: HlsConfig) => Loader<LoaderContext> {
  return class CollapsSafeHlsLoader implements Loader<LoaderContext> {
    private inner: Loader<LoaderContext>;
    public context: LoaderContext | null = null;

    constructor(config: HlsConfig) {
      this.inner = new BaseLoader(config);
    }

    public get stats(): LoaderStats {
      return this.inner.stats;
    }

    public destroy(): void {
      this.context = null;
      this.inner.destroy();
    }

    public abort(): void {
      this.inner.abort();
    }

    public getCacheAge(): number | null {
      return this.inner.getCacheAge ? this.inner.getCacheAge() : null;
    }

    public getResponseHeader(name: string): string | null {
      return this.inner.getResponseHeader ? this.inner.getResponseHeader(name) : null;
    }

    public load(
      context: LoaderContext,
      config: LoaderConfiguration,
      callbacks: LoaderCallbacks<LoaderContext>
    ): void {
      this.context = context;
      if (!(isCollapsStream || isCollapsCdnUrl(context.url))) {
        this.inner.load(context, config, callbacks);
        return;
      }

      const encodedUrl = encodeCollapsCdnUrl(context.url);
      if (encodedUrl === context.url) {
        this.inner.load(context, config, callbacks);
        return;
      }

      let retriedPlain = false;
      const encodedContext: LoaderContext = { ...context, url: encodedUrl };
      const wrappedCallbacks: LoaderCallbacks<LoaderContext> = {
        onSuccess: (response, stats, _ctx, networkDetails) => {
          const restoredUrl = restoreCollapsLogicalUrl(context.url, response.url);
          callbacks.onSuccess({ ...response, url: restoredUrl }, stats, context, networkDetails);
        },
        onError: (response, _ctx, networkDetails, stats) => {
          if (!retriedPlain && response.code >= 400) {
            retriedPlain = true;
            this.inner.load(context, config, callbacks);
            return;
          }
          callbacks.onError(response, context, networkDetails, stats);
        },
        onTimeout: (stats, _ctx, networkDetails) => {
          callbacks.onTimeout(stats, context, networkDetails);
        },
        onAbort: callbacks.onAbort
          ? (stats, _ctx, networkDetails) => {
              callbacks.onAbort?.(stats, context, networkDetails);
            }
          : undefined,
        onProgress: callbacks.onProgress
          ? (stats, _ctx, data, networkDetails) => {
              callbacks.onProgress?.(stats, context, data, networkDetails);
            }
          : undefined,
      };

      this.inner.load(encodedContext, config, wrappedCallbacks);
    }
  };
}

function createEmptyStats(): LoaderStats {
  return {
    aborted: false,
    loaded: 0,
    retry: 0,
    total: 0,
    chunkCount: 0,
    bwEstimate: 0,
    loading: { start: 0, first: 0, end: 0 },
    parsing: { start: 0, end: 0 },
    buffering: { start: 0, first: 0, end: 0 },
  };
}

/**
 * Returns a custom hls.js Loader that uses Chromium WebView's unpatched `CapacitorWebFetch`
 * (avoiding CapacitorHttp's broken XMLHttpRequest patch which fails on `arraybuffer` and `readystatechange`).
 */
export function createNativeWebFetchHlsLoader() {
  return class NativeWebFetchHlsLoader implements Loader<LoaderContext> {
    public context: LoaderContext | null = null;
    public stats: LoaderStats = createEmptyStats();
    private abortController: AbortController | null = null;
    private responseHeaders: Headers | null = null;
    private timeoutId: ReturnType<typeof setTimeout> | null = null;
    private destroyed = false;

    constructor(_config: HlsConfig) {}

    public destroy(): void {
      this.destroyed = true;
      this.abort();
      this.context = null;
      this.responseHeaders = null;
    }

    public abort(): void {
      if (this.timeoutId !== null) {
        clearTimeout(this.timeoutId);
        this.timeoutId = null;
      }
      if (this.abortController) {
        this.stats.aborted = true;
        try {
          this.abortController.abort();
        } catch {}
        this.abortController = null;
      }
    }

    public getCacheAge(): number | null {
      const age = this.responseHeaders?.get('age');
      if (!age) return null;
      const num = parseFloat(age);
      return Number.isFinite(num) ? num : null;
    }

    public getResponseHeader(name: string): string | null {
      return this.responseHeaders?.get(name) ?? null;
    }

    public load(
      context: LoaderContext,
      config: LoaderConfiguration,
      callbacks: LoaderCallbacks<LoaderContext>
    ): void {
      this.context = context;
      this.responseHeaders = null;
      const startTime = performance.now();
      this.stats = {
        ...createEmptyStats(),
        loading: { start: startTime, first: 0, end: 0 },
      };

      const controller = new AbortController();
      this.abortController = controller;

      const timeoutMs =
        config?.loadPolicy?.maxLoadTimeMs ||
        config?.timeout ||
        20000;

      let timedOut = false;
      this.timeoutId = setTimeout(() => {
        timedOut = true;
        try {
          controller.abort();
        } catch {}
        callbacks.onTimeout(this.stats, context, null);
      }, timeoutMs);

      const headers = new Headers(context.headers || {});
      if (context.rangeEnd) {
        headers.set('Range', `bytes=${context.rangeStart || 0}-${context.rangeEnd - 1}`);
      }

      const win = typeof window !== 'undefined' ? (window as any) : (globalThis as any);
      const rawFetch: typeof fetch =
        typeof win.CapacitorWebFetch === 'function' ? win.CapacitorWebFetch : globalThis.fetch;

      rawFetch
        .call(win, context.url, {
          method: 'GET',
          headers,
          signal: controller.signal,
          mode: 'cors',
        })
        .then(async (res) => {
          if (this.destroyed || timedOut || this.stats.aborted) return;
          this.responseHeaders = res.headers;
          this.stats.loading.first = Math.max(startTime, performance.now());

          if (!res.ok) {
            if (this.timeoutId !== null) {
              clearTimeout(this.timeoutId);
              this.timeoutId = null;
            }
            callbacks.onError(
              { code: res.status, text: res.statusText || `HTTP ${res.status}` },
              context,
              res,
              this.stats
            );
            return;
          }

          const isBinary = context.responseType === 'arraybuffer';
          const data = isBinary ? await res.arrayBuffer() : await res.text();
          if (this.destroyed || timedOut || this.stats.aborted) return;

          if (this.timeoutId !== null) {
            clearTimeout(this.timeoutId);
            this.timeoutId = null;
          }

          const endTime = Math.max(this.stats.loading.first, performance.now());
          const byteLen =
            data instanceof ArrayBuffer ? data.byteLength : typeof data === 'string' ? data.length : 0;
          const contentLen = parseInt(res.headers.get('content-length') || '', 10);
          const total = Number.isFinite(contentLen) && contentLen > 0 ? contentLen : byteLen;

          this.stats.loaded = byteLen;
          this.stats.total = total;
          this.stats.chunkCount = 1;
          this.stats.loading.end = endTime;

          callbacks.onSuccess(
            {
              url: res.url || context.url,
              data,
              code: res.status,
              text: typeof data === 'string' ? data : undefined,
            },
            this.stats,
            context,
            res
          );
        })
        .catch((err: any) => {
          if (this.timeoutId !== null) {
            clearTimeout(this.timeoutId);
            this.timeoutId = null;
          }
          if (this.destroyed || timedOut) return;
          if (this.stats.aborted || err?.name === 'AbortError') {
            callbacks.onAbort?.(this.stats, context, null);
            return;
          }
          callbacks.onError(
            { code: 0, text: err?.message || 'Network error' },
            context,
            null,
            this.stats
          );
        });
    }
  };
}
