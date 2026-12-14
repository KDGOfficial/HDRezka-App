import React, { useEffect, useState } from 'react';
import {
  Users,
  Plus,
  LogIn,
  RefreshCw,
  Lock,
  Globe,
  Mic,
  Copy,
  Link2,
  LogOut,
  Play,
  Film,
  Settings,
  MessageSquare,
  ListVideo,
  Check,
  Wifi,
  WifiOff,
  AlertCircle,
  X,
  Crown,
  Sparkles,
} from 'lucide-react';
import {
  WatchTogetherControlMode,
  parseWatchTogetherInvite,
} from '../../shared/watchTogether';
import { useWatchTogetherStore } from '../stores/useWatchTogetherStore';
import { useTranslation } from '../i18n';
import { WatchTogetherCatalogModal } from '../components/WatchTogetherCatalogModal';
import {
  WatchTogetherChatPanel,
  WatchTogetherParticipantsVoicePanel,
  WatchTogetherQueuePanel,
} from '../components/WatchTogetherRoomPanels';

type RoomTab = 'chat' | 'participants' | 'queue';

export const WatchTogetherPage: React.FC = () => {
  const { t } = useTranslation();
  const {
    connectionMode,
    cloudBrokerUrl,
    nickname,
    serverUrl,
    lanShareUrl,
    connectionStatus,
    rttMs,
    room,
    participantId,
    publicRooms,
    loadingPublicRooms,
    error,
    pendingInvite,
    pendingMediaForRoom,
    unreadChatCount,
    initServerInfo,
    setConnectionMode,
    setNickname,
    setServerUrl,
    clearError,
    setPendingInvite,
    fetchPublicRooms,
    canControlPlayback,
    getInviteLink,
    createRoom,
    joinRoom,
    leaveRoom,
    updateRoomSettings,
    setRoomMedia,
    addToQueue,
    openRoomMediaInPlayer,
  } = useWatchTogetherStore();

  const [serverDraft, setServerDraft] = useState(serverUrl);
  const [joinInput, setJoinInput] = useState('');
  const [joinPassword, setJoinPassword] = useState('');
  const [activeTab, setActiveTab] = useState<RoomTab>('chat');
  const [copiedFlag, setCopiedFlag] = useState<'code' | 'link' | null>(null);
  const [catalogModalMode, setCatalogModalMode] = useState<'select' | 'queue' | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);

  // Create room form state
  const [roomName, setRoomName] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [roomPassword, setRoomPassword] = useState('');
  const [maxParticipants, setMaxParticipants] = useState(10);
  const [allowInviteLink, setAllowInviteLink] = useState(true);
  const [controlMode, setControlMode] = useState<WatchTogetherControlMode>('everyone');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [pauseOnBuffer, setPauseOnBuffer] = useState(false);

  // Room settings edit form state
  const [editName, setEditName] = useState('');
  const [editPublic, setEditPublic] = useState(true);
  const [editPassword, setEditPassword] = useState('');
  const [editMaxParticipants, setEditMaxParticipants] = useState(10);
  const [editAllowInvite, setEditAllowInvite] = useState(true);
  const [editControlMode, setEditControlMode] = useState<WatchTogetherControlMode>('everyone');
  const [editVoiceEnabled, setEditVoiceEnabled] = useState(true);
  const [editPauseOnBuffer, setEditPauseOnBuffer] = useState(false);

  useEffect(() => {
    initServerInfo().then(() => {
      if (!useWatchTogetherStore.getState().room) {
        fetchPublicRooms();
      }
    });
  }, [initServerInfo, fetchPublicRooms]);

  useEffect(() => {
    setServerDraft(serverUrl);
  }, [serverUrl]);

  useEffect(() => {
    if (pendingMediaForRoom && !room) {
      setRoomName(pendingMediaForRoom.title);
      setShowCreateModal(true);
    }
  }, [pendingMediaForRoom, room]);

  useEffect(() => {
    if (pendingInvite) {
      setJoinInput(pendingInvite.code);
    }
  }, [pendingInvite]);

  useEffect(() => {
    if (!showCreateModal && !showSettingsModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showCreateModal) setShowCreateModal(false);
      if (showSettingsModal) setShowSettingsModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showCreateModal, showSettingsModal]);

  const mapErrorText = (code: string | null): string | null => {
    if (!code) return null;
    if (code === 'room_not_found' || code === 'room_closed') return t.watchTogether.errorRoomNotFound;
    if (code === 'invalid_password') return t.watchTogether.errorInvalidPassword;
    if (code === 'room_full') return t.watchTogether.errorRoomFull;
    if (code === 'invites_disabled') return t.watchTogether.errorInvitesDisabled;
    if (code === 'kicked') return t.watchTogether.errorKicked;
    if (
      code === 'network_error' ||
      code === 'no_server_url' ||
      code === 'cloud_connect_failed' ||
      code === 'cloud_disconnected' ||
      code === 'timeout'
    ) {
      return t.watchTogether.errorNetwork;
    }
    return code;
  };

  const handleCopy = (text: string, which: 'code' | 'link') => {
    try {
      navigator.clipboard?.writeText(text);
    } catch {}
    setCopiedFlag(which);
    setTimeout(() => setCopiedFlag(null), 1800);
  };

  const handleSaveServer = (e: React.FormEvent) => {
    e.preventDefault();
    setServerUrl(serverDraft);
    fetchPublicRooms();
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await createRoom({
      name: roomName.trim() || t.watchTogether.roomNamePlaceholder,
      isPublic,
      password: roomPassword.trim() || undefined,
      maxParticipants,
      allowInviteLink,
      controlMode,
      voiceEnabled,
      pauseOnBuffer,
      media: pendingMediaForRoom || null,
    });
    if (ok) {
      setShowCreateModal(false);
      setRoomPassword('');
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseWatchTogetherInvite(joinInput);
    if (!parsed) return;
    const isLink = /:\/\/|watch\//i.test(joinInput);
    await joinRoom({
      code: parsed.code,
      password: joinPassword.trim() || undefined,
      viaInvite: isLink || Boolean(pendingInvite),
      serverUrl: parsed.serverUrl || pendingInvite?.serverUrl,
    });
  };

  const openEditSettings = () => {
    if (!room) return;
    setEditName(room.settings.name);
    setEditPublic(room.settings.isPublic);
    setEditPassword('');
    setEditMaxParticipants(room.settings.maxParticipants);
    setEditAllowInvite(room.settings.allowInviteLink);
    setEditControlMode(room.settings.controlMode);
    setEditVoiceEnabled(room.settings.voiceEnabled);
    setEditPauseOnBuffer(room.settings.pauseOnBuffer);
    setShowSettingsModal(true);
  };

  const handleSaveRoomSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const patch: any = {
      name: editName.trim() || room?.settings.name,
      isPublic: editPublic,
      maxParticipants: editMaxParticipants,
      allowInviteLink: editAllowInvite,
      controlMode: editControlMode,
      voiceEnabled: editVoiceEnabled,
      pauseOnBuffer: editPauseOnBuffer,
    };
    if (editPassword.trim()) {
      patch.password = editPassword.trim();
    }
    const ok = await updateRoomSettings(patch);
    if (ok) setShowSettingsModal(false);
  };

  const errorText = mapErrorText(error);
  const isHost = Boolean(room && participantId && room.hostId === participantId);
  const canControl = canControlPlayback();
  const nicknameInitial = (nickname.trim() || 'U').slice(0, 1).toUpperCase();

  return (
    <div className="max-w-6xl mx-auto space-y-5 pb-10">
      {/* Deep Link Invite Confirmation Banner */}
      {pendingInvite && !room && (
        <div className="p-4 rounded-3xl cinema-panel border border-brand-ember/45 bg-gradient-to-r from-[#FF124F]/15 to-[#FF7A00]/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-sm font-extrabold text-white">{t.watchTogether.invitePromptTitle}</div>
            <p className="text-xs text-zinc-300">
              {t.watchTogether.invitePromptDesc.replace('{code}', pendingInvite.code)}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                joinRoom({
                  code: pendingInvite.code,
                  password: joinPassword.trim() || undefined,
                  viaInvite: true,
                  serverUrl: pendingInvite.serverUrl,
                })
              }
              className="min-h-[40px] px-4 py-2 rounded-xl btn-ember text-xs font-extrabold text-white cursor-pointer"
            >
              {t.watchTogether.joinBtn}
            </button>
            <button
              type="button"
              onClick={() => setPendingInvite(null)}
              className="min-h-[40px] min-w-[40px] p-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-zinc-300 flex items-center justify-center cursor-pointer"
              aria-label={t.watchTogether.cancelBtn}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Error banner */}
      {errorText && (
        <div
          role="alert"
          className="p-3.5 rounded-2xl bg-red-950/55 border border-red-500/40 flex items-center justify-between gap-3 text-xs text-red-200"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span className="truncate">{errorText}</span>
          </div>
          <button
            type="button"
            onClick={clearError}
            className="p-1.5 rounded-lg hover:bg-white/10 text-red-200 cursor-pointer shrink-0"
            aria-label={t.common.closeNotification}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* LOBBY VIEW */}
      {!room ? (
        <div className="space-y-5">
          {/* Hero Cinema Card */}
          <div className="relative overflow-hidden rounded-3xl cinema-panel border border-brand-ember/25 p-5 sm:p-6">
            <div
              className="absolute -top-20 -right-16 w-56 h-56 rounded-full opacity-25 blur-3xl pointer-events-none"
              style={{ background: 'radial-gradient(circle, #FF124F 0%, transparent 72%)' }}
            />
            <div
              className="absolute -bottom-24 -left-16 w-56 h-56 rounded-full opacity-20 blur-3xl pointer-events-none"
              style={{ background: 'radial-gradient(circle, #FF7A00 0%, transparent 72%)' }}
            />

            <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-4 min-w-0">
                <div className="w-12 h-12 rounded-2xl btn-ember flex items-center justify-center shrink-0 shadow-lg">
                  <Users className="w-6 h-6 text-white" />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h1 className="text-2xl sm:text-3xl font-display font-black text-white [text-wrap:balance]">
                      {t.watchTogether.title}
                    </h1>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                        connectionMode === 'cloud'
                          ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
                          : 'bg-white/[0.06] border-white/12 text-zinc-300'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          connectionMode === 'cloud' ? 'bg-emerald-400' : 'bg-brand-orange'
                        }`}
                      />
                      <span>
                        {connectionMode === 'cloud'
                          ? t.watchTogether.modeCloud
                          : t.watchTogether.modeCustom}
                      </span>
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-zinc-400 max-w-2xl [text-wrap:pretty]">
                    {t.watchTogether.subtitle}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  clearError();
                  setShowCreateModal(true);
                }}
                className="min-h-[44px] px-5 py-2.5 rounded-2xl btn-ember text-sm font-extrabold text-white flex items-center justify-center gap-2 cursor-pointer shrink-0 shadow-lg"
              >
                <Plus className="w-4 h-4" />
                <span>{t.watchTogether.createRoomBtn}</span>
              </button>
            </div>
          </div>

          {/* 2-Column Action Bento Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left: Quick Join Card */}
            <form
              onSubmit={handleJoinSubmit}
              aria-labelledby="wt-join-heading"
              className="lg:col-span-7 p-5 rounded-3xl cinema-panel border border-white/[0.08] flex flex-col justify-between gap-4"
            >
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-brand-ember/15 border border-brand-ember/30 flex items-center justify-center shrink-0">
                  <LogIn className="w-4 h-4 text-brand-orange" />
                </div>
                <h2 id="wt-join-heading" className="text-sm sm:text-base font-extrabold text-white [text-wrap:balance]">
                  {t.watchTogether.joinRoomTitle}
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                <div className="sm:col-span-6 space-y-1">
                  <label htmlFor="wt-join-code" className="sr-only">
                    {t.watchTogether.joinCodePlaceholder}
                  </label>
                  <input
                    id="wt-join-code"
                    name="roomCode"
                    type="text"
                    value={joinInput}
                    onChange={(e) => setJoinInput(e.target.value)}
                    placeholder={t.watchTogether.joinCodePlaceholder}
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    enterKeyHint="next"
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-black/45 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-brand-ember/60"
                  />
                </div>
                <div className="sm:col-span-4 space-y-1">
                  <label htmlFor="wt-join-password" className="sr-only">
                    {t.watchTogether.passwordPlaceholder}
                  </label>
                  <input
                    id="wt-join-password"
                    name="roomPassword"
                    type="password"
                    value={joinPassword}
                    onChange={(e) => setJoinPassword(e.target.value)}
                    placeholder={t.watchTogether.passwordPlaceholder}
                    autoComplete="off"
                    enterKeyHint="go"
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-black/45 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-brand-ember/60"
                  />
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={!joinInput.trim() || connectionStatus === 'connecting'}
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl btn-ember text-xs font-extrabold text-white disabled:opacity-45 cursor-pointer"
                  >
                    {t.watchTogether.joinBtn}
                  </button>
                </div>
              </div>
            </form>

            {/* Right: Profile & Server Connection Card */}
            <div className="lg:col-span-5 p-5 rounded-3xl cinema-panel border border-white/[0.08] space-y-4">
              {/* Nickname */}
              <div className="space-y-2">
                <label
                  htmlFor="wt-nickname-input"
                  className="text-xs font-extrabold text-zinc-300 flex items-center gap-2"
                >
                  <Users className="w-3.5 h-3.5 text-brand-orange" />
                  <span>{t.watchTogether.nicknameLabel}</span>
                </label>
                <div className="flex items-center gap-2.5">
                  <div
                    aria-hidden="true"
                    className="w-11 h-11 rounded-2xl btn-ember flex items-center justify-center text-sm font-black text-white shrink-0 shadow"
                  >
                    {nicknameInitial}
                  </div>
                  <input
                    id="wt-nickname-input"
                    name="nickname"
                    type="text"
                    maxLength={32}
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    placeholder={t.watchTogether.nicknamePlaceholder}
                    autoComplete="nickname"
                    className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2 rounded-2xl bg-black/45 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-brand-ember/60"
                  />
                </div>
              </div>

              <div className="border-t border-white/[0.07]" />

              {/* Connection Mode */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-extrabold text-zinc-300 flex items-center gap-1.5">
                    <Wifi className="w-3.5 h-3.5 text-brand-orange" />
                    <span>{t.watchTogether.serverLabel}</span>
                  </span>
                  <div className="inline-flex p-0.5 rounded-xl bg-black/45 border border-white/[0.08]">
                    <button
                      type="button"
                      aria-pressed={connectionMode === 'cloud'}
                      onClick={() => {
                        setConnectionMode('cloud');
                        fetchPublicRooms();
                      }}
                      className={`min-h-[30px] px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                        connectionMode === 'cloud'
                          ? 'btn-ember text-white shadow'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      <Globe className="w-3 h-3" />
                      <span>{t.watchTogether.modeCloud}</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={connectionMode === 'custom'}
                      onClick={() => {
                        setConnectionMode('custom');
                        fetchPublicRooms();
                      }}
                      className={`min-h-[30px] px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                        connectionMode === 'custom'
                          ? 'btn-ember text-white shadow'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      <Wifi className="w-3 h-3" />
                      <span>{t.watchTogether.modeCustom}</span>
                    </button>
                  </div>
                </div>

                {connectionMode === 'cloud' ? (
                  <div
                    title={cloudBrokerUrl}
                    className="px-3 py-2 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 space-y-1"
                  >
                    <div className="flex items-center gap-2 text-[11px] text-emerald-200 font-semibold">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                      <span className="leading-snug">{t.watchTogether.cloudReadyHint}</span>
                    </div>
                    <div className="text-[10px] text-zinc-400 font-mono truncate pl-4">
                      {cloudBrokerUrl}
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSaveServer} className="space-y-2">
                    {lanShareUrl && (
                      <div className="text-[11px] text-zinc-400 font-mono truncate">
                        {t.watchTogether.serverLanHint.replace('{url}', lanShareUrl)}
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <label htmlFor="wt-server-url" className="sr-only">
                        {t.watchTogether.serverPlaceholder}
                      </label>
                      <input
                        id="wt-server-url"
                        name="serverUrl"
                        type="text"
                        value={serverDraft}
                        onChange={(e) => setServerDraft(e.target.value)}
                        placeholder={t.watchTogether.serverPlaceholder}
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        className="flex-1 min-w-0 min-h-[40px] px-3 py-2 rounded-xl bg-black/45 border border-white/12 text-xs font-mono text-white placeholder:text-zinc-500 focus:outline-none focus:border-brand-ember/60"
                      />
                      <button
                        type="submit"
                        className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/[0.09] hover:bg-white/[0.16] text-xs font-bold text-white cursor-pointer shrink-0"
                      >
                        {t.watchTogether.serverSaveBtn}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>

          {/* Open Public Rooms */}
          <div className="p-5 rounded-3xl cinema-panel border border-white/[0.08] space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Globe className="w-4 h-4 text-brand-orange shrink-0" />
                <h2 className="text-sm sm:text-base font-extrabold text-white [text-wrap:balance]">
                  {t.watchTogether.publicRoomsTitle}
                </h2>
                <span className="px-2 py-0.5 rounded-full bg-white/[0.07] border border-white/[0.08] text-[11px] font-bold text-zinc-300">
                  {publicRooms.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => fetchPublicRooms()}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] text-xs font-bold text-zinc-200 flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingPublicRooms ? 'animate-spin' : ''}`} />
                <span>{t.watchTogether.refreshRooms}</span>
              </button>
            </div>

            {publicRooms.length === 0 ? (
              <div className="py-10 px-4 flex flex-col items-center justify-center text-center space-y-3">
                <div className="relative">
                  <div
                    className="absolute inset-0 rounded-2xl blur-xl opacity-30 pointer-events-none"
                    style={{ background: 'linear-gradient(135deg, #FF124F 0%, #FF7A00 100%)' }}
                  />
                  <div className="relative w-14 h-14 rounded-2xl bg-white/[0.05] border border-white/10 flex items-center justify-center">
                    <Sparkles className="w-6 h-6 text-brand-orange" />
                  </div>
                </div>
                <p className="text-sm text-zinc-400 max-w-md [text-wrap:pretty]">
                  {t.watchTogether.noPublicRooms}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    clearError();
                    setShowCreateModal(true);
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-xl btn-ember text-xs font-extrabold text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t.watchTogether.createRoomBtn}</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {publicRooms.map((r) => (
                  <div
                    key={r.id}
                    className="p-3.5 rounded-2xl bg-white/[0.04] hover:bg-white/[0.07] border border-white/[0.08] hover:border-brand-ember/35 flex items-center gap-3.5 transition-colors"
                  >
                    {r.media?.poster ? (
                      <img
                        src={r.media.poster}
                        alt={r.media.title}
                        className="w-14 h-20 rounded-xl object-cover shrink-0 bg-black/40 shadow"
                      />
                    ) : (
                      <div className="w-14 h-20 rounded-xl bg-white/[0.06] border border-white/[0.06] flex items-center justify-center shrink-0">
                        <Film className="w-5 h-5 text-zinc-500" />
                      </div>
                    )}
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-extrabold text-white truncate">{r.name}</span>
                        {r.hasPassword && (
                          <span className="p-1 rounded-md bg-amber-500/15 text-amber-400 shrink-0" title={t.watchTogether.privateRoom}>
                            <Lock className="w-3 h-3" />
                          </span>
                        )}
                        {r.voiceEnabled && (
                          <span className="p-1 rounded-md bg-emerald-500/15 text-emerald-400 shrink-0" title={t.watchTogether.voiceTitle}>
                            <Mic className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-zinc-400 truncate">
                        {r.media ? r.media.title : r.hostName}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-zinc-400 pt-0.5">
                        <span className="px-2 py-0.5 rounded-md bg-white/[0.06] font-mono font-bold text-zinc-200">
                          {r.code}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-white/[0.04] text-zinc-300">
                          {t.watchTogether.participantsCount
                            .replace('{count}', String(r.participantCount))
                            .replace('{max}', String(r.maxParticipants))}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (r.hasPassword) {
                          setJoinInput(r.code);
                        } else {
                          joinRoom({ code: r.code });
                        }
                      }}
                      className="min-h-[40px] px-4 py-2 rounded-xl btn-ember text-xs font-extrabold text-white cursor-pointer shrink-0"
                    >
                      {t.watchTogether.joinBtn}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* ACTIVE ROOM VIEW */
        <div className="space-y-4">
          {/* Room Header Bar */}
          <div className="p-4 sm:p-5 rounded-3xl cinema-panel border border-brand-ember/25 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-11 h-11 rounded-2xl btn-ember flex items-center justify-center shrink-0 shadow">
                <Users className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base sm:text-lg font-extrabold text-white truncate">
                    {room.settings.name}
                  </h2>
                  <button
                    type="button"
                    onClick={() => handleCopy(room.code, 'code')}
                    title={t.watchTogether.copyCodeBtn}
                    className="px-2.5 py-0.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-[11px] font-mono font-bold text-brand-orange cursor-pointer transition-colors"
                  >
                    {t.watchTogether.inviteCodeLabel}: {room.code}
                  </button>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      connectionStatus === 'connected'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {connectionStatus === 'connected' ? (
                      <Wifi className="w-3 h-3" />
                    ) : (
                      <WifiOff className="w-3 h-3" />
                    )}
                    {connectionStatus === 'connected'
                      ? t.watchTogether.pingLabel.replace('{ms}', String(rttMs))
                      : t.watchTogether.serverReconnecting}
                  </span>
                </div>
                <div className="text-xs text-zinc-400 mt-1 flex items-center gap-2 flex-wrap">
                  <span>
                    {t.watchTogether.participantsCount
                      .replace('{count}', String(room.participants.length))
                      .replace('{max}', String(room.settings.maxParticipants))}
                  </span>
                  <span>·</span>
                  <span>
                    {room.settings.controlMode === 'everyone'
                      ? t.watchTogether.controlEveryone
                      : t.watchTogether.controlHostOnly}
                  </span>
                  {isHost && (
                    <>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1 text-amber-300 font-bold">
                        <Crown className="w-3 h-3" />
                        {t.watchTogether.hostBadge}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleCopy(room.code, 'code')}
                className="min-h-[38px] px-3 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
              >
                {copiedFlag === 'code' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedFlag === 'code' ? t.watchTogether.copiedToast : t.watchTogether.copyCodeBtn}</span>
              </button>

              {room.settings.allowInviteLink && (
                <button
                  type="button"
                  onClick={() => handleCopy(getInviteLink(), 'link')}
                  className="min-h-[38px] px-3 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedFlag === 'link' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedFlag === 'link' ? t.watchTogether.copiedToast : t.watchTogether.copyLinkBtn}</span>
                </button>
              )}

              {isHost && (
                <button
                  type="button"
                  onClick={openEditSettings}
                  className="min-h-[38px] min-w-[38px] p-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] text-zinc-200 flex items-center justify-center cursor-pointer"
                  title={t.watchTogether.roomSettingsBtn}
                  aria-label={t.watchTogether.roomSettingsBtn}
                >
                  <Settings className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => leaveRoom()}
                className="min-h-[38px] px-3 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/35 border border-red-500/35 text-xs font-bold text-red-200 flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{t.watchTogether.leaveRoomBtn}</span>
              </button>
            </div>
          </div>

          {/* Now Playing Cinema Card */}
          <div className="relative overflow-hidden p-4 sm:p-5 rounded-3xl cinema-panel border border-white/[0.09] flex flex-col sm:flex-row items-start sm:items-center gap-4">
            {room.media?.poster && (
              <img
                src={room.media.poster}
                alt=""
                aria-hidden="true"
                className="absolute inset-0 w-full h-full object-cover opacity-15 blur-2xl scale-110 pointer-events-none select-none"
              />
            )}

            {room.media?.poster ? (
              <img
                src={room.media.poster}
                alt={room.media.title}
                className="relative z-10 w-20 h-28 sm:w-24 sm:h-36 rounded-2xl object-cover shrink-0 bg-black/40 shadow-lg"
              />
            ) : (
              <div className="relative z-10 w-20 h-28 sm:w-24 sm:h-36 rounded-2xl bg-white/[0.06] border border-white/[0.08] flex items-center justify-center shrink-0">
                <Film className="w-7 h-7 text-zinc-500" />
              </div>
            )}

            <div className="relative z-10 flex-1 min-w-0 space-y-1.5">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-brand-orange">
                {t.watchTogether.nowPlayingTitle}
              </div>
              {room.media ? (
                <>
                  <div className="text-lg sm:text-xl font-extrabold text-white truncate">
                    {room.media.title}
                    {room.media.year ? ` (${room.media.year})` : ''}
                  </div>
                  <div className="flex items-center flex-wrap gap-2 text-xs text-zinc-300">
                    {room.media.season && room.media.episode && (
                      <span className="px-2.5 py-0.5 rounded-lg bg-white/[0.08] font-bold">
                        S{room.media.season} E{room.media.episode}
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg font-bold ${
                        room.playback.isPlaying
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          room.playback.isPlaying ? 'bg-emerald-400' : 'bg-amber-400'
                        }`}
                      />
                      {room.playback.isPlaying ? t.watchTogether.playingBadge : t.watchTogether.pausedBadge}
                    </span>
                    <span className="text-zinc-400">{t.watchTogether.individualDubHint}</span>
                  </div>
                </>
              ) : (
                <p className="text-xs sm:text-sm text-zinc-400">{t.watchTogether.noMediaSelected}</p>
              )}

              <div className="flex items-center flex-wrap gap-2 pt-2">
                {room.media && (
                  <button
                    type="button"
                    onClick={() => openRoomMediaInPlayer(true)}
                    className="min-h-[42px] px-4 py-2 rounded-xl btn-ember text-xs font-extrabold text-white flex items-center gap-2 cursor-pointer"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>{t.watchTogether.openPlayerBtn}</span>
                  </button>
                )}
                {canControl && (
                  <button
                    type="button"
                    onClick={() => setCatalogModalMode('select')}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-xs font-bold text-white flex items-center gap-2 cursor-pointer"
                  >
                    <Film className="w-4 h-4" />
                    <span>{t.watchTogether.chooseContentBtn}</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Room Interactive Panels (Chat + Participants/Voice + Queue) */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Mobile Tabs */}
            <div className="flex lg:hidden p-1 rounded-2xl cinema-panel border border-white/[0.08] gap-1">
              {(
                [
                  { id: 'chat', label: t.watchTogether.chatTab, icon: MessageSquare, badge: unreadChatCount },
                  {
                    id: 'participants',
                    label: t.watchTogether.participantsTab,
                    icon: Users,
                    badge: room.participants.length,
                  },
                  { id: 'queue', label: t.watchTogether.queueTab, icon: ListVideo, badge: room.queue.length },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex-1 min-h-[40px] py-2 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                      active ? 'btn-ember text-white' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{tab.label}</span>
                    {tab.badge > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-black/35 text-[10px]">{tab.badge}</span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Chat Panel */}
            <div
              className={`lg:col-span-2 h-[440px] p-4 rounded-3xl cinema-panel border border-white/[0.08] flex flex-col ${
                activeTab !== 'chat' ? 'hidden lg:flex' : 'flex'
              }`}
            >
              <WatchTogetherChatPanel />
            </div>

            {/* Right Column: Participants/Voice & Queue */}
            <div className="space-y-4">
              <div
                className={`h-[260px] lg:h-[212px] p-4 rounded-3xl cinema-panel border border-white/[0.08] flex flex-col ${
                  activeTab !== 'participants' ? 'hidden lg:flex' : 'flex'
                }`}
              >
                <WatchTogetherParticipantsVoicePanel />
              </div>

              <div
                className={`h-[260px] lg:h-[212px] p-4 rounded-3xl cinema-panel border border-white/[0.08] flex flex-col ${
                  activeTab !== 'queue' ? 'hidden lg:flex' : 'flex'
                }`}
              >
                <WatchTogetherQueuePanel onOpenCatalogForQueue={() => setCatalogModalMode('queue')} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CREATE ROOM MODAL */}
      {showCreateModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="wt-create-modal-title"
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-fadeIn"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowCreateModal(false);
          }}
        >
          <form
            onSubmit={handleCreateSubmit}
            className="w-full max-w-lg max-h-[88vh] overflow-y-auto rounded-3xl cinema-panel border border-white/12 p-5 sm:p-6 space-y-4 shadow-elevated"
          >
            <div className="flex items-center justify-between">
              <h3 id="wt-create-modal-title" className="text-base font-extrabold text-white">
                {t.watchTogether.createRoomBtn}
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="min-h-[36px] min-w-[36px] p-1.5 rounded-xl bg-white/[0.07] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
                aria-label={t.watchTogether.cancelBtn}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="wt-create-name" className="block text-xs font-bold text-zinc-300">
                {t.watchTogether.roomNameLabel}
              </label>
              <input
                id="wt-create-name"
                name="roomName"
                type="text"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder={t.watchTogether.roomNamePlaceholder}
                maxLength={60}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-black/45 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-brand-ember/60"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <span className="block text-xs font-bold text-zinc-300">{t.watchTogether.visibilityLabel}</span>
                <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-black/45 border border-white/10">
                  <button
                    type="button"
                    aria-pressed={isPublic}
                    onClick={() => setIsPublic(true)}
                    className={`min-h-[36px] py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                      isPublic ? 'btn-ember text-white' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {t.watchTogether.publicRoom}
                  </button>
                  <button
                    type="button"
                    aria-pressed={!isPublic}
                    onClick={() => setIsPublic(false)}
                    className={`min-h-[36px] py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                      !isPublic ? 'btn-ember text-white' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {t.watchTogether.privateRoom}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="wt-create-max" className="block text-xs font-bold text-zinc-300">
                  {t.watchTogether.maxParticipantsLabel}
                </label>
                <input
                  id="wt-create-max"
                  name="maxParticipants"
                  type="number"
                  min={2}
                  max={50}
                  value={maxParticipants}
                  onChange={(e) => setMaxParticipants(Number(e.target.value) || 10)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-black/45 border border-white/12 text-sm text-white focus:outline-none focus:border-brand-ember/60"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="wt-create-password" className="block text-xs font-bold text-zinc-300">
                {t.watchTogether.passwordOptionalLabel}
              </label>
              <input
                id="wt-create-password"
                name="roomPassword"
                type="password"
                value={roomPassword}
                onChange={(e) => setRoomPassword(e.target.value)}
                placeholder={t.watchTogether.passwordPlaceholder}
                autoComplete="new-password"
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-black/45 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-brand-ember/60"
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-bold text-zinc-300">{t.watchTogether.controlModeLabel}</span>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-black/45 border border-white/10">
                <button
                  type="button"
                  aria-pressed={controlMode === 'host-only'}
                  onClick={() => setControlMode('host-only')}
                  className={`min-h-[36px] py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    controlMode === 'host-only' ? 'btn-ember text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {t.watchTogether.controlHostOnly}
                </button>
                <button
                  type="button"
                  aria-pressed={controlMode === 'everyone'}
                  onClick={() => setControlMode('everyone')}
                  className={`min-h-[36px] py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    controlMode === 'everyone' ? 'btn-ember text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {t.watchTogether.controlEveryone}
                </button>
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <label className="min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-white/[0.03] border border-white/[0.06] flex items-center justify-between gap-3 text-xs text-zinc-200 cursor-pointer">
                <span>{t.watchTogether.allowInviteLinkLabel}</span>
                <input
                  type="checkbox"
                  checked={allowInviteLink}
                  onChange={(e) => setAllowInviteLink(e.target.checked)}
                  className="w-4 h-4 accent-[#FF333D] shrink-0"
                />
              </label>
              <label className="min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-white/[0.03] border border-white/[0.06] flex items-center justify-between gap-3 text-xs text-zinc-200 cursor-pointer">
                <span>{t.watchTogether.voiceEnabledLabel}</span>
                <input
                  type="checkbox"
                  checked={voiceEnabled}
                  onChange={(e) => setVoiceEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#FF333D] shrink-0"
                />
              </label>
              <label className="min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-white/[0.03] border border-white/[0.06] flex items-center justify-between gap-3 text-xs text-zinc-200 cursor-pointer">
                <span>{t.watchTogether.pauseOnBufferLabel}</span>
                <input
                  type="checkbox"
                  checked={pauseOnBuffer}
                  onChange={(e) => setPauseOnBuffer(e.target.checked)}
                  className="w-4 h-4 accent-[#FF333D] shrink-0"
                />
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-bold text-zinc-200 cursor-pointer"
              >
                {t.watchTogether.cancelBtn}
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 py-2 rounded-xl btn-ember text-xs font-extrabold text-white cursor-pointer"
              >
                {t.watchTogether.createSubmitBtn}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* HOST ROOM SETTINGS MODAL */}
      {showSettingsModal && room && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="wt-settings-modal-title"
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-fadeIn"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowSettingsModal(false);
          }}
        >
          <form
            onSubmit={handleSaveRoomSettings}
            className="w-full max-w-lg max-h-[88vh] overflow-y-auto rounded-3xl cinema-panel border border-white/12 p-5 sm:p-6 space-y-4 shadow-elevated"
          >
            <div className="flex items-center justify-between">
              <h3 id="wt-settings-modal-title" className="text-base font-extrabold text-white">
                {t.watchTogether.roomSettingsBtn}
              </h3>
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="min-h-[36px] min-w-[36px] p-1.5 rounded-xl bg-white/[0.07] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
                aria-label={t.watchTogether.cancelBtn}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="wt-edit-name" className="block text-xs font-bold text-zinc-300">
                {t.watchTogether.roomNameLabel}
              </label>
              <input
                id="wt-edit-name"
                name="roomName"
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                maxLength={60}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-black/45 border border-white/12 text-sm text-white focus:outline-none focus:border-brand-ember/60"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <span className="block text-xs font-bold text-zinc-300">{t.watchTogether.visibilityLabel}</span>
                <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-black/45 border border-white/10">
                  <button
                    type="button"
                    aria-pressed={editPublic}
                    onClick={() => setEditPublic(true)}
                    className={`min-h-[36px] py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                      editPublic ? 'btn-ember text-white' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {t.watchTogether.publicRoom}
                  </button>
                  <button
                    type="button"
                    aria-pressed={!editPublic}
                    onClick={() => setEditPublic(false)}
                    className={`min-h-[36px] py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                      !editPublic ? 'btn-ember text-white' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {t.watchTogether.privateRoom}
                  </button>
                </div>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="wt-edit-max" className="block text-xs font-bold text-zinc-300">
                  {t.watchTogether.maxParticipantsLabel}
                </label>
                <input
                  id="wt-edit-max"
                  name="maxParticipants"
                  type="number"
                  min={Math.max(2, room.participants.length)}
                  max={50}
                  value={editMaxParticipants}
                  onChange={(e) => setEditMaxParticipants(Number(e.target.value) || 10)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-black/45 border border-white/12 text-sm text-white focus:outline-none focus:border-brand-ember/60"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="wt-edit-password" className="block text-xs font-bold text-zinc-300">
                {t.watchTogether.passwordOptionalLabel}
              </label>
              <input
                id="wt-edit-password"
                name="roomPassword"
                type="password"
                value={editPassword}
                onChange={(e) => setEditPassword(e.target.value)}
                placeholder={t.watchTogether.passwordPlaceholder}
                autoComplete="new-password"
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-black/45 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-brand-ember/60"
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-bold text-zinc-300">{t.watchTogether.controlModeLabel}</span>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-black/45 border border-white/10">
                <button
                  type="button"
                  aria-pressed={editControlMode === 'host-only'}
                  onClick={() => setEditControlMode('host-only')}
                  className={`min-h-[36px] py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    editControlMode === 'host-only' ? 'btn-ember text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {t.watchTogether.controlHostOnly}
                </button>
                <button
                  type="button"
                  aria-pressed={editControlMode === 'everyone'}
                  onClick={() => setEditControlMode('everyone')}
                  className={`min-h-[36px] py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    editControlMode === 'everyone' ? 'btn-ember text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {t.watchTogether.controlEveryone}
                </button>
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <label className="min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-white/[0.03] border border-white/[0.06] flex items-center justify-between gap-3 text-xs text-zinc-200 cursor-pointer">
                <span>{t.watchTogether.allowInviteLinkLabel}</span>
                <input
                  type="checkbox"
                  checked={editAllowInvite}
                  onChange={(e) => setEditAllowInvite(e.target.checked)}
                  className="w-4 h-4 accent-[#FF333D] shrink-0"
                />
              </label>
              <label className="min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-white/[0.03] border border-white/[0.06] flex items-center justify-between gap-3 text-xs text-zinc-200 cursor-pointer">
                <span>{t.watchTogether.voiceEnabledLabel}</span>
                <input
                  type="checkbox"
                  checked={editVoiceEnabled}
                  onChange={(e) => setEditVoiceEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#FF333D] shrink-0"
                />
              </label>
              <label className="min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-white/[0.03] border border-white/[0.06] flex items-center justify-between gap-3 text-xs text-zinc-200 cursor-pointer">
                <span>{t.watchTogether.pauseOnBufferLabel}</span>
                <input
                  type="checkbox"
                  checked={editPauseOnBuffer}
                  onChange={(e) => setEditPauseOnBuffer(e.target.checked)}
                  className="w-4 h-4 accent-[#FF333D] shrink-0"
                />
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-bold text-zinc-200 cursor-pointer"
              >
                {t.watchTogether.cancelBtn}
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 py-2 rounded-xl btn-ember text-xs font-extrabold text-white cursor-pointer"
              >
                {t.watchTogether.saveSettingsBtn}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CATALOG PICKER MODAL */}
      <WatchTogetherCatalogModal
        isOpen={catalogModalMode !== null}
        mode={catalogModalMode || 'select'}
        canSelectNow={canControl}
        onClose={() => setCatalogModalMode(null)}
        onSelectNow={async (media) => {
          await setRoomMedia(media, { autoPlay: true, startPositionSec: 0 });
        }}
        onAddToQueue={async (media) => {
          await addToQueue(media);
        }}
      />
    </div>
  );
};
