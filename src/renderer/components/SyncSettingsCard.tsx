import React, { useEffect, useState } from 'react';
import { RefreshCw, Copy, Check, Smartphone, Cloud, Wifi, Server } from 'lucide-react';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useMediaStore } from '../stores/useMediaStore';
import { useTranslation } from '../i18n';
import { isElectronPlatform } from '../../shared/platform';
import { createDefaultSyncConfig, SyncStatus } from '../../shared/sync';

export const SyncSettingsCard: React.FC = () => {
  const { settings, updateSettings } = useSettingsStore();
  const { loadWatchHistory, loadFavorites } = useMediaStore();
  const { t } = useTranslation();
  const isDesktop = isElectronPlatform();

  const syncCfg = settings.sync || createDefaultSyncConfig(isDesktop ? 'windows' : 'android');
  const [status, setStatus] = useState<SyncStatus>({ state: 'idle', lastSyncedAt: syncCfg.lastSyncedAt });
  const [syncCodeInput, setSyncCodeInput] = useState('');
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const refreshStatus = async () => {
    if (!window.api?.getSyncStatus) return;
    try {
      const s = await window.api.getSyncStatus();
      setStatus(s);
    } catch {}
  };

  useEffect(() => {
    refreshStatus();
  }, [syncCfg.lanServerEnabled, syncCfg.enabled, syncCfg.mode]);

  const patchSync = async (patch: Partial<typeof syncCfg>) => {
    await updateSettings({
      sync: {
        ...syncCfg,
        ...patch,
      },
    });
    setTimeout(refreshStatus, 250);
  };

  const handleSyncNow = async () => {
    if (!window.api?.syncNow) return;
    setStatus((prev) => ({ ...prev, state: 'syncing', error: undefined }));
    setFeedback(null);
    try {
      const res = await window.api.syncNow();
      setStatus(res);
      await loadWatchHistory();
      await loadFavorites();
    } catch (err: any) {
      setStatus((prev) => ({ ...prev, state: 'error', error: err?.message || 'Sync error' }));
    }
  };

  const handleApplyCode = async () => {
    if (!window.api?.applySyncCode) return;
    setFeedback(null);
    const res = await window.api.applySyncCode(syncCodeInput.trim());
    if (res.ok) {
      if (res.status) setStatus(res.status);
      setFeedback({ ok: true, text: t.sync.codeApplied });
      setSyncCodeInput('');
      const refreshed = await window.api.getSettings();
      useSettingsStore.setState({ settings: refreshed });
      await loadWatchHistory();
      await loadFavorites();
    } else {
      setFeedback({ ok: false, text: res.error || t.sync.invalidCode });
    }
  };

  const handleCopy = async (text: string, idx: number) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx(null), 1800);
    } catch {}
  };

  const lastSyncedLabel = status.lastSyncedAt
    ? `${t.sync.syncedAt}: ${new Date(status.lastSyncedAt).toLocaleTimeString()}`
    : t.sync.neverSynced;

  return (
    <section className="cinema-panel rounded-2xl p-5 sm:p-6 border border-white/[0.08] space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl btn-ember flex items-center justify-center shrink-0">
            <Smartphone className="w-5 h-5 text-white" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-display font-bold text-white">
              {t.sync.title}
            </h2>
            <p className="text-xs text-white/60 mt-0.5">{t.sync.subtitle}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSyncNow}
          disabled={status.state === 'syncing'}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${status.state === 'syncing' ? 'animate-spin text-[#FF7A00]' : ''}`} />
          <span>{status.state === 'syncing' ? t.sync.syncing : t.sync.syncNow}</span>
        </button>
      </div>

      {/* Enable Auto-Sync + Mode selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
        <label className="flex items-center gap-2.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={Boolean(syncCfg.enabled)}
            onChange={(e) => patchSync({ enabled: e.target.checked })}
            className="w-4 h-4 accent-[#FF333D] rounded"
          />
          <span className="text-sm font-medium text-white/90">{t.sync.enable}</span>
        </label>

        <div className="flex items-center gap-1.5 bg-white/[0.04] p-1 rounded-xl border border-white/[0.06]">
          {(
            [
              { id: 'lan', label: t.sync.modeLan, icon: Wifi },
              { id: 'gist', label: t.sync.modeGist, icon: Cloud },
              { id: 'custom', label: t.sync.modeCustom, icon: Server },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => patchSync({ mode: id })}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                syncCfg.mode === id
                  ? 'btn-ember text-white shadow-sm'
                  : 'text-white/65 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Mode 1: LAN Wi-Fi Sync */}
      {syncCfg.mode === 'lan' && (
        <div className="space-y-3 pt-1">
          {isDesktop ? (
            <>
              <label className="flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={Boolean(syncCfg.lanServerEnabled)}
                  onChange={(e) => patchSync({ lanServerEnabled: e.target.checked })}
                  className="w-4 h-4 accent-[#FF333D] rounded"
                />
                <span className="text-xs sm:text-sm text-white/85">{t.sync.lanServerToggle}</span>
              </label>

              {status.lanServerRunning && status.lanUrls && status.lanUrls.length > 0 ? (
                <div className="space-y-2">
                  <p className="text-xs text-emerald-400 font-medium">{t.sync.lanServerActive}</p>
                  {status.lanUrls.map((code, idx) => (
                    <div
                      key={code}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-black/40 border border-white/[0.08]"
                    >
                      <code className="text-xs font-mono text-amber-300 truncate">{code}</code>
                      <button
                        type="button"
                        onClick={() => handleCopy(code, idx)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white shrink-0"
                      >
                        {copiedIdx === idx ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                            <span>{t.sync.copied}</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>{t.sync.copyCode}</span>
                          </>
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-white/50">{t.sync.lanServerStopped}</p>
              )}
            </>
          ) : (
            <div className="space-y-2">
              <label className="block text-xs font-medium text-white/75">{t.sync.connectPcLabel}</label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={syncCodeInput}
                  onChange={(e) => setSyncCodeInput(e.target.value)}
                  placeholder={t.sync.connectPcPlaceholder}
                  className="flex-1 px-3 py-2.5 rounded-xl bg-black/40 border border-white/[0.1] text-xs font-mono text-white placeholder:text-white/30 focus:outline-none focus:border-[#FF333D]"
                />
                <button
                  type="button"
                  onClick={handleApplyCode}
                  disabled={!syncCodeInput.trim()}
                  className="px-4 py-2.5 rounded-xl btn-ember text-xs font-bold text-white disabled:opacity-40 shrink-0"
                >
                  {t.sync.connectBtn}
                </button>
              </div>
              {syncCfg.lanHostUrl && (
                <p className="text-[11px] font-mono text-white/50 truncate">
                  {syncCfg.lanHostUrl}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Mode 2: Cloud GitHub Gist Sync */}
      {syncCfg.mode === 'gist' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div>
            <label className="block text-xs font-medium text-white/70 mb-1">{t.sync.gistTokenLabel}</label>
            <input
              type="password"
              value={syncCfg.gistToken || ''}
              onChange={(e) => patchSync({ gistToken: e.target.value })}
              placeholder="ghp_..."
              className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/[0.1] text-xs font-mono text-white focus:outline-none focus:border-[#FF333D]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-white/70 mb-1">{t.sync.gistIdLabel}</label>
            <input
              type="text"
              value={syncCfg.gistId || ''}
              onChange={(e) => patchSync({ gistId: e.target.value })}
              placeholder="auto"
              className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/[0.1] text-xs font-mono text-white focus:outline-none focus:border-[#FF333D]"
            />
          </div>
        </div>
      )}

      {/* Mode 3: Custom HTTP Endpoint Sync */}
      {syncCfg.mode === 'custom' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div>
            <label className="block text-xs font-medium text-white/70 mb-1">{t.sync.customUrlLabel}</label>
            <input
              type="url"
              value={syncCfg.customUrl || ''}
              onChange={(e) => patchSync({ customUrl: e.target.value })}
              placeholder="https://..."
              className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/[0.1] text-xs font-mono text-white focus:outline-none focus:border-[#FF333D]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-white/70 mb-1">{t.sync.customTokenLabel}</label>
            <input
              type="password"
              value={syncCfg.customToken || ''}
              onChange={(e) => patchSync({ customToken: e.target.value })}
              placeholder="Bearer ..."
              className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/[0.1] text-xs font-mono text-white focus:outline-none focus:border-[#FF333D]"
            />
          </div>
        </div>
      )}

      {/* Status footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-xs">
        <span className="text-white/55">{lastSyncedLabel}</span>
        {feedback && (
          <span className={feedback.ok ? 'text-emerald-400 font-medium' : 'text-rose-400 font-medium'}>
            {feedback.text}
          </span>
        )}
        {!feedback && status.error && (
          <span className="text-rose-400 font-medium">{status.error}</span>
        )}
      </div>
    </section>
  );
};
