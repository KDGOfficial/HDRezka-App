import React, { useEffect, useState } from 'react';
import {
  RefreshCw,
  Copy,
  Check,
  Smartphone,
  Cloud,
  Wifi,
  Server,
  HardDrive,
  Headphones,
  CloudOff,
  Monitor,
  Unlink,
  Bell,
  ChevronDown,
  ChevronUp,
  Lock,
  Save,
  FolderOpen,
} from 'lucide-react';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useMediaStore } from '../stores/useMediaStore';
import { useAudioBridgeStore } from '../stores/useAudioBridgeStore';
import { useTranslation } from '../i18n';
import { isElectronPlatform } from '../../shared/platform';
import {
  createDefaultGoogleDriveConfig,
  createDefaultSyncConfig,
  SyncStatus,
} from '../../shared/sync';
import { LOCAL_BACKUP_PUBLIC_PATH, LocalBackupInfo } from '../../shared/localBackup';

export const SyncSettingsCard: React.FC = () => {
  const { settings, updateSettings, activeProfile, setProfileModalOpen } = useSettingsStore();
  const { loadWatchHistory, loadFavorites } = useMediaStore();
  const {
    pcOnline,
    androidOnline,
    isSending,
    isReceiving,
    peerName,
    stopTransfer,
    refreshConfig: refreshAudioConfig,
  } = useAudioBridgeStore();
  const { t } = useTranslation();
  const isDesktop = isElectronPlatform();

  const syncCfg = settings.sync || createDefaultSyncConfig(isDesktop ? 'windows' : 'android');
  const gdCfg = syncCfg.googleDrive || createDefaultGoogleDriveConfig();
  const isLocalOnly = Boolean(activeProfile?.localOnly);

  const [status, setStatus] = useState<SyncStatus>({ state: 'idle', lastSyncedAt: syncCfg.lastSyncedAt });
  const [syncCodeInput, setSyncCodeInput] = useState('');
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Google Drive UI state
  const [gdTokenInput, setGdTokenInput] = useState('');
  const [gdClientIdInput, setGdClientIdInput] = useState(gdCfg.clientId || '');
  const [gdClientSecretInput, setGdClientSecretInput] = useState(gdCfg.clientSecret || '');
  const [showOAuthAdvanced, setShowOAuthAdvanced] = useState(false);
  const [gdBusy, setGdBusy] = useState(false);
  const [gdFeedback, setGdFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [backupInfo, setBackupInfo] = useState<LocalBackupInfo>({
    supported: false,
    publicPath: LOCAL_BACKUP_PUBLIC_PATH,
    restoredFrom: null,
  });
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const refreshStatus = async () => {
    if (!window.api?.getSyncStatus) return;
    try {
      const s = await window.api.getSyncStatus();
      setStatus(s);
    } catch {}
  };

  useEffect(() => {
    refreshStatus();
    refreshAudioConfig();
    if (!isDesktop && window.api?.getLocalBackupInfo) {
      window.api.getLocalBackupInfo().then(setBackupInfo).catch(() => {});
    }
  }, [syncCfg.lanServerEnabled, syncCfg.enabled, syncCfg.mode, activeProfile?.id]);

  useEffect(() => {
    setGdClientIdInput(gdCfg.clientId || '');
    setGdClientSecretInput(gdCfg.clientSecret || '');
  }, [gdCfg.clientId, gdCfg.clientSecret]);

  const patchSync = async (patch: Partial<typeof syncCfg>) => {
    await updateSettings({
      sync: {
        ...syncCfg,
        ...patch,
      },
    });
    setTimeout(() => {
      refreshStatus();
      refreshAudioConfig();
    }, 250);
  };

  const handleSyncNow = async () => {
    if (!window.api?.syncNow || isLocalOnly) return;
    setStatus((prev) => ({ ...prev, state: 'syncing', error: undefined }));
    setFeedback(null);
    try {
      const res = await window.api.syncNow();
      setStatus(res);
      await loadWatchHistory();
      await loadFavorites();
      useSettingsStore.getState().bumpLibraryRevision();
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
      await refreshAudioConfig();
      await loadWatchHistory();
      await loadFavorites();
      useSettingsStore.getState().bumpLibraryRevision();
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

  const handleConnectGDriveToken = async () => {
    if (!window.api?.startGoogleDriveAuth || !gdTokenInput.trim() || isLocalOnly) return;
    setGdBusy(true);
    setGdFeedback(null);
    try {
      const res = await window.api.startGoogleDriveAuth({
        accessToken: gdTokenInput.trim(),
        clientId: gdClientIdInput.trim() || undefined,
        clientSecret: gdClientSecretInput.trim() || undefined,
      });
      if (res.ok) {
        if (res.settings) useSettingsStore.setState({ settings: res.settings });
        if (res.status) setStatus(res.status);
        setGdTokenInput('');
        setGdFeedback({ ok: true, text: t.sync.codeApplied });
        await loadWatchHistory();
        await loadFavorites();
        useSettingsStore.getState().bumpLibraryRevision();
      } else {
        if (res.settings) useSettingsStore.setState({ settings: res.settings });
        if (res.status) setStatus(res.status);
        setGdFeedback({ ok: false, text: res.error || 'Google Drive error' });
      }
    } finally {
      setGdBusy(false);
    }
  };

  const handleConnectGDriveBrowser = async () => {
    if (!window.api?.startGoogleDriveAuth || isLocalOnly) return;
    setGdBusy(true);
    setGdFeedback(null);
    try {
      const res = await window.api.startGoogleDriveAuth({
        clientId: gdClientIdInput.trim() || undefined,
        clientSecret: gdClientSecretInput.trim() || undefined,
      });
      if (res.ok) {
        if (res.settings) useSettingsStore.setState({ settings: res.settings });
        if (res.status) setStatus(res.status);
        setGdFeedback({ ok: true, text: t.sync.codeApplied });
        await loadWatchHistory();
        await loadFavorites();
        useSettingsStore.getState().bumpLibraryRevision();
      } else {
        if (res.needsCredentials) setShowOAuthAdvanced(true);
        setGdFeedback({
          ok: false,
          text: res.needsCredentials ? t.gdrive.needsCredentialsHint : res.error || 'Google Drive OAuth error',
        });
      }
    } finally {
      setGdBusy(false);
    }
  };

  const handleGDriveSyncNow = async () => {
    if (!window.api?.syncGoogleDriveNow || isLocalOnly) return;
    setGdBusy(true);
    setGdFeedback(null);
    try {
      const res = await window.api.syncGoogleDriveNow();
      setStatus(res);
      const refreshed = await window.api.getSettings();
      useSettingsStore.setState({ settings: refreshed });
      await loadWatchHistory();
      await loadFavorites();
      useSettingsStore.getState().bumpLibraryRevision();
      if (res.googleDrive?.error) {
        setGdFeedback({ ok: false, text: res.googleDrive.error });
      } else {
        setGdFeedback({ ok: true, text: t.sync.codeApplied });
      }
    } finally {
      setGdBusy(false);
    }
  };

  const handleGDriveDisconnect = async () => {
    if (!window.api?.disconnectGoogleDrive) return;
    setGdBusy(true);
    try {
      const res = await window.api.disconnectGoogleDrive();
      if (res.settings) useSettingsStore.setState({ settings: res.settings });
      if (res.status) setStatus(res.status);
      setGdFeedback(null);
    } finally {
      setGdBusy(false);
    }
  };

  const handleReenableGDriveReminders = async () => {
    await patchSync({
      googleDrive: {
        ...gdCfg,
        reminderDismissed: false,
        reminderDismissedAt: undefined,
      },
    });
  };

  const handleLocalBackupSaveNow = async () => {
    if (!window.api?.backupLocalNow) return;
    setBackupBusy(true);
    setBackupFeedback(null);
    try {
      const res = await window.api.backupLocalNow();
      if (res?.info) setBackupInfo(res.info);
      setBackupFeedback(
        res?.ok
          ? { ok: true, text: t.localBackup.savedSuccess }
          : { ok: false, text: t.localBackup.restoreError }
      );
    } finally {
      setBackupBusy(false);
    }
  };

  const handleLocalBackupRestoreFile = async () => {
    if (!window.api?.restoreLocalBackupFromFile) return;
    setBackupBusy(true);
    setBackupFeedback(null);
    try {
      const res = await window.api.restoreLocalBackupFromFile();
      if (res?.cancelled) return;
      if (res?.ok) {
        if (res.info) setBackupInfo(res.info);
        if (res.settings) useSettingsStore.setState({ settings: res.settings });
        await useSettingsStore.getState().loadSettings();
        await loadWatchHistory();
        await loadFavorites();
        useSettingsStore.getState().bumpLibraryRevision();
        setBackupFeedback({ ok: true, text: t.localBackup.restoredFileSuccess });
      } else {
        setBackupFeedback({ ok: false, text: res?.error || t.localBackup.restoreError });
      }
    } finally {
      setBackupBusy(false);
    }
  };

  const lastSyncedLabel = status.lastSyncedAt
    ? `${t.sync.syncedAt}: ${new Date(status.lastSyncedAt).toLocaleTimeString()}`
    : t.sync.neverSynced;

  const gdConnected = Boolean(gdCfg.connected && (gdCfg.accessToken || gdCfg.refreshToken));
  const linkedDevices = status.linkedDevices || [];

  return (
    <div className="space-y-4">
      {/* Local-Only Profile Banner */}
      {isLocalOnly && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <CloudOff className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <p className="text-xs text-amber-200 leading-relaxed">{t.sync.localOnlyNotice}</p>
          </div>
          <button
            type="button"
            onClick={() => setProfileModalOpen(true)}
            className="px-3.5 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/30 text-xs font-bold text-amber-200 shrink-0 cursor-pointer"
          >
            {t.profiles.switchBtn}
          </button>
        </div>
      )}

      {/* Android On-Device Backup Card (survives APK uninstall/reinstall) */}
      {!isDesktop && (
        <section className="cinema-panel rounded-2xl p-5 sm:p-6 border border-white/[0.08] space-y-3.5">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <HardDrive className="w-5 h-5 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-display font-bold text-white">
                {t.localBackup.title}
              </h2>
              <p className="text-xs text-white/60 mt-0.5 leading-relaxed">{t.localBackup.desc}</p>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-black/30 border border-white/[0.06] space-y-1 text-xs">
            <div className="text-white/50">{t.localBackup.pathLabel}:</div>
            <code className="block font-mono text-[11px] text-brand-orange break-all">
              {backupInfo.publicPath || LOCAL_BACKUP_PUBLIC_PATH}
            </code>
            {backupInfo.lastSavedAt ? (
              <div className="text-[11px] text-emerald-300/90 pt-0.5">
                {t.localBackup.savedAt}: {new Date(backupInfo.lastSavedAt).toLocaleString()}
              </div>
            ) : null}
          </div>

          {backupFeedback && (
            <div
              className={`text-xs px-3 py-2 rounded-xl border ${
                backupFeedback.ok
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
              }`}
            >
              {backupFeedback.text}
            </div>
          )}

          {backupInfo.hadGoogleDriveWithoutToken && !gdConnected && !isLocalOnly && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200">
              <span>
                {t.localBackup.reconnectDriveHint}
                {backupInfo.googleDriveEmail ? ` (${backupInfo.googleDriveEmail})` : ''}
              </span>
              <button
                type="button"
                disabled={gdBusy}
                onClick={handleConnectGDriveBrowser}
                className="px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/30 text-[11px] font-bold text-amber-100 shrink-0 cursor-pointer"
              >
                {t.gdrive.connectBtn}
              </button>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={backupBusy}
              onClick={handleLocalBackupSaveNow}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl btn-ember text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{t.localBackup.saveNow}</span>
            </button>
            <button
              type="button"
              disabled={backupBusy}
              onClick={handleLocalBackupRestoreFile}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.12] text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-brand-orange" />
              <span>{t.localBackup.restoreFromFile}</span>
            </button>
          </div>
        </section>
      )}

      {/* 1. PC <-> Android LAN / Gist / Custom Auto-Sync */}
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
            disabled={status.state === 'syncing' || isLocalOnly}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white transition-colors disabled:opacity-50 cursor-pointer"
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
              disabled={isLocalOnly}
              checked={Boolean(syncCfg.enabled) && !isLocalOnly}
              onChange={(e) => patchSync({ enabled: e.target.checked })}
              className="w-4 h-4 accent-[#FF333D] rounded"
            />
            <span className="text-sm font-medium text-white/90">{t.sync.enable}</span>
          </label>

          <div className="flex flex-wrap items-center gap-1.5 bg-white/[0.04] p-1 rounded-xl border border-white/[0.06]">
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
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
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
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white shrink-0 cursor-pointer"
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
                    className="px-4 py-2.5 rounded-xl btn-ember text-xs font-bold text-white disabled:opacity-40 shrink-0 cursor-pointer"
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

        {/* Linked devices strip */}
        {linkedDevices.length > 0 && (
          <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
            <div className="text-[11px] font-semibold text-white/60">{t.sync.linkedDevicesTitle}</div>
            <div className="flex flex-wrap gap-1.5">
              {linkedDevices.map((dev) => (
                <span
                  key={dev.deviceId}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/[0.1] text-[11px] font-semibold text-white/90"
                >
                  {dev.platform === 'android' ? (
                    <Smartphone className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Monitor className="w-3 h-3 text-[#FF7A00]" />
                  )}
                  <span>{dev.deviceName}</span>
                </span>
              ))}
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

      {/* 2. Personal Google Drive Cloud Backup & Linked Sync */}
      <section
        id="gdrive-sync-section"
        className="cinema-panel rounded-2xl p-5 sm:p-6 border border-white/[0.08] space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-sky-500 flex items-center justify-center shrink-0 shadow-md">
              <HardDrive className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-display font-bold text-white">
                {t.gdrive.title}
              </h2>
              <p className="text-xs text-white/60 mt-0.5">{t.gdrive.subtitle}</p>
            </div>
          </div>

          {gdConnected && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={gdBusy || isLocalOnly}
                onClick={handleGDriveSyncNow}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl btn-ember text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${gdBusy ? 'animate-spin' : ''}`} />
                <span>{t.gdrive.syncBackupBtn}</span>
              </button>
              <button
                type="button"
                disabled={gdBusy}
                onClick={handleGDriveDisconnect}
                title={t.gdrive.disconnectBtn}
                aria-label={t.gdrive.disconnectBtn}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.07] hover:bg-rose-500/20 text-xs font-semibold text-white/80 hover:text-rose-300 cursor-pointer"
              >
                <Unlink className="w-3.5 h-3.5" />
                <span>{t.gdrive.disconnectBtn}</span>
              </button>
            </div>
          )}
        </div>

        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-[11px] text-emerald-200/90">
          {t.gdrive.autoMergeNote}
        </div>

        {gdConnected ? (
          <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-xl bg-black/35 border border-emerald-500/30">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-white truncate">
                  {t.gdrive.connectedAs}: <span className="text-emerald-300">{gdCfg.accountEmail || 'Google Drive'}</span>
                </div>
                <div className="text-[11px] text-emerald-300/80 font-mono mt-0.5 truncate">
                  {t.gdrive.folderLabel}
                </div>
                <div className="text-[11px] text-white/55 mt-0.5">
                  {gdCfg.lastSyncedAt
                    ? `${t.sync.syncedAt}: ${new Date(gdCfg.lastSyncedAt).toLocaleString()}`
                    : t.sync.neverSynced}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-white/75 leading-relaxed">{t.gdrive.browserAuthHint}</p>

            {/* Primary 1-Click Default Browser Connection (Windows & Android) */}
            <div>
              <button
                type="button"
                disabled={gdBusy || isLocalOnly}
                onClick={handleConnectGDriveBrowser}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 px-5 py-3 rounded-xl btn-ember text-xs sm:text-sm font-extrabold text-white shadow-md disabled:opacity-40 cursor-pointer"
              >
                {gdBusy ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Cloud className="w-4 h-4" />
                )}
                <span>{gdBusy ? t.gdrive.connecting : t.gdrive.connectBtn}</span>
              </button>
            </div>

            {/* Optional Advanced Fallback (Custom Client ID / Direct Access Token) */}
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowOAuthAdvanced((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/65 hover:text-white cursor-pointer"
              >
                {showOAuthAdvanced ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                <span>{t.gdrive.oauthAdvancedToggle}</span>
              </button>

              {showOAuthAdvanced && (
                <div className="mt-2.5 p-3.5 rounded-xl bg-black/35 border border-white/[0.08] space-y-3">
                  <p className="text-[11px] text-white/55 leading-relaxed">{t.gdrive.tokenHint}</p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-white/70 mb-1">
                        {t.gdrive.clientIdLabel}
                      </label>
                      <input
                        type="text"
                        value={gdClientIdInput}
                        onChange={(e) => setGdClientIdInput(e.target.value)}
                        placeholder="123456-xxx.apps.googleusercontent.com"
                        className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/[0.1] text-xs font-mono text-white focus:outline-none focus:border-[#FF333D]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-white/70 mb-1">
                        {t.gdrive.clientSecretLabel}
                      </label>
                      <input
                        type="password"
                        value={gdClientSecretInput}
                        onChange={(e) => setGdClientSecretInput(e.target.value)}
                        placeholder="GOCSPX-..."
                        className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/[0.1] text-xs font-mono text-white focus:outline-none focus:border-[#FF333D]"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!gdClientIdInput.trim() || gdBusy || isLocalOnly}
                    onClick={handleConnectGDriveBrowser}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/[0.1] hover:bg-white/[0.16] text-xs font-bold text-white disabled:opacity-40 cursor-pointer"
                  >
                    <Cloud className="w-3.5 h-3.5 text-sky-400" />
                    <span>{gdBusy ? t.gdrive.connecting : t.gdrive.connectWithBrowserBtn}</span>
                  </button>

                  <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
                    <label className="block text-[11px] font-medium text-white/70">{t.gdrive.tokenLabel}</label>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="password"
                        disabled={isLocalOnly || gdBusy}
                        value={gdTokenInput}
                        onChange={(e) => setGdTokenInput(e.target.value)}
                        placeholder={t.gdrive.tokenPlaceholder}
                        className="flex-1 px-3 py-2 rounded-xl bg-black/50 border border-white/[0.1] text-xs font-mono text-white placeholder:text-white/30 focus:outline-none focus:border-[#FF333D]"
                      />
                      <button
                        type="button"
                        disabled={!gdTokenInput.trim() || gdBusy || isLocalOnly}
                        onClick={handleConnectGDriveToken}
                        className="px-4 py-2 rounded-xl bg-white/[0.1] hover:bg-white/[0.16] text-xs font-bold text-white disabled:opacity-40 shrink-0 cursor-pointer"
                      >
                        {gdBusy ? t.gdrive.connecting : t.gdrive.connectWithTokenBtn}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {gdCfg.reminderDismissed && !isLocalOnly && (
              <div className="flex items-center justify-between pt-2 border-t border-white/[0.06]">
                <span className="text-[11px] text-amber-300/80 flex items-center gap-1.5">
                  <Lock className="w-3 h-3" />
                  <span>{t.gdrive.dismissedWarningTitle}</span>
                </span>
                <button
                  type="button"
                  onClick={handleReenableGDriveReminders}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] text-[11px] font-bold text-white cursor-pointer"
                >
                  <Bell className="w-3 h-3 text-[#FF7A00]" />
                  <span>{t.gdrive.enableRemindersBtn}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {gdFeedback && (
          <div className={`text-xs font-medium ${gdFeedback.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
            {gdFeedback.text}
          </div>
        )}
      </section>

      {/* 3. Wi-Fi Audio Transfer Bridge (PC <-> Android) */}
      <section className="cinema-panel rounded-2xl p-5 sm:p-6 border border-white/[0.08] space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#FF124F] to-[#FF7A00] flex items-center justify-center shrink-0">
              <Headphones className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-display font-bold text-white">
                {t.audioBridge.title}
              </h2>
              <p className="text-xs text-white/60 mt-0.5">{t.audioBridge.subtitle}</p>
            </div>
          </div>

          {(isSending || isReceiving) && (
            <button
              type="button"
              onClick={() => stopTransfer()}
              className="px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/35 text-xs font-bold text-rose-200 cursor-pointer"
            >
              {t.audioBridge.stopTransfer}
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="p-3 rounded-xl bg-black/35 border border-white/[0.07] flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-bold text-white">
              <Monitor className="w-4 h-4 text-[#FF7A00]" />
              <span>{t.audioBridge.pcLabel}</span>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                pcOnline
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : 'bg-white/[0.06] text-white/45'
              }`}
            >
              {pcOnline ? t.audioBridge.onlineTag : t.audioBridge.offlineTag}
            </span>
          </div>

          <div className="p-3 rounded-xl bg-black/35 border border-white/[0.07] flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-bold text-white">
              <Smartphone className="w-4 h-4 text-emerald-400" />
              <span>{t.audioBridge.androidLabel}</span>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                androidOnline
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : 'bg-white/[0.06] text-white/45'
              }`}
            >
              {androidOnline ? t.audioBridge.onlineTag : t.audioBridge.offlineTag}
            </span>
          </div>
        </div>

        {isSending && (
          <p className="text-xs text-emerald-400 font-semibold">
            {t.audioBridge.sendingToPeer.replace('{peer}', peerName || 'Peer')}
          </p>
        )}
        {isReceiving && (
          <p className="text-xs text-emerald-400 font-semibold">
            {t.audioBridge.receivingFromPeer.replace('{peer}', peerName || 'Peer')}
          </p>
        )}
        {!isSending && !isReceiving && (!pcOnline || !androidOnline) && (
          <p className="text-[11px] text-white/55">{t.audioBridge.peerOffline}</p>
        )}
      </section>
    </div>
  );
};
