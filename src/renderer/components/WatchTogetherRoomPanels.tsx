import React, { useState, useRef, useEffect } from 'react';
import {
  Send,
  Trash2,
  Bell,
  BellOff,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  PhoneCall,
  PhoneOff,
  Crown,
  ThumbsUp,
  Play,
  Plus,
  Monitor,
  Smartphone,
  Globe,
  UserMinus,
  Shield,
  Film,
  Loader2,
} from 'lucide-react';
import { QUICK_REACTION_EMOJIS } from '../../shared/watchTogether';
import { useWatchTogetherStore } from '../stores/useWatchTogetherStore';
import { useTranslation } from '../i18n';

function formatMessageTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export const WatchTogetherChatPanel: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { t } = useTranslation();
  const {
    room,
    participantId,
    notificationsMuted,
    sendMessage,
    deleteMessage,
    toggleMessageReaction,
    sendReactionBurst,
    toggleNotificationsMuted,
    markChatRead,
  } = useWatchTogetherStore();

  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [reactingMsgId, setReactingMsgId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    markChatRead();
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [room?.messages.length, markChatRead]);

  if (!room) return null;

  const isHost = room.hostId === participantId;

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = text.trim();
    if (!clean || sending) return;
    setSending(true);
    setText('');
    try {
      await sendMessage(clean);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Top quick reactions & notification mute bar */}
      <div className="flex items-center justify-between gap-2 pb-2.5 mb-2 border-b border-white/[0.07]">
        <div className="flex items-center gap-1 overflow-x-auto scrollbar-none">
          {QUICK_REACTION_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => sendReactionBurst(emoji)}
              className="w-7 h-7 rounded-xl bg-white/[0.05] hover:bg-white/[0.14] flex items-center justify-center text-sm transition-transform active:scale-90 cursor-pointer shrink-0"
              title={emoji}
            >
              {emoji}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={toggleNotificationsMuted}
          title={notificationsMuted ? t.watchTogether.muteNotifOn : t.watchTogether.muteNotifOff}
          aria-label={notificationsMuted ? t.watchTogether.muteNotifOn : t.watchTogether.muteNotifOff}
          className={`px-2.5 py-1 rounded-xl text-[11px] font-bold flex items-center gap-1.5 cursor-pointer shrink-0 ${
            notificationsMuted
              ? 'bg-amber-500/20 text-amber-300 border border-amber-400/30'
              : 'bg-white/[0.05] text-zinc-400 hover:text-white'
          }`}
        >
          {notificationsMuted ? <BellOff className="w-3.5 h-3.5" /> : <Bell className="w-3.5 h-3.5" />}
          {!compact && (
            <span>{notificationsMuted ? t.watchTogether.muteNotifOn : t.watchTogether.muteNotifOff}</span>
          )}
        </button>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 min-h-0">
        {room.messages.length === 0 ? (
          <div className="text-center text-xs text-zinc-500 py-8">{t.watchTogether.noMessagesYet}</div>
        ) : (
          room.messages.map((msg) => {
            if (msg.type === 'system') {
              if (notificationsMuted) return null;
              return (
                <div key={msg.id} className="flex items-center justify-center">
                  <span className="px-2.5 py-1 rounded-full bg-white/[0.05] text-[11px] text-zinc-400">
                    {msg.text} · {formatMessageTime(msg.createdAt)}
                  </span>
                </div>
              );
            }

            const isOwn = msg.senderId === participantId;
            const canDelete = !msg.deleted && (isOwn || isHost);
            const reactionEntries = Object.entries(msg.reactions || {}).filter(([, users]) => users.length > 0);

            return (
              <div
                key={msg.id}
                className={`group flex items-start gap-2.5 ${isOwn ? 'flex-row-reverse' : ''}`}
              >
                <div
                  className="w-7 h-7 rounded-xl flex items-center justify-center text-xs font-bold text-white shrink-0 mt-0.5"
                  style={{ background: msg.senderAvatarColor || '#FF333D' }}
                >
                  {msg.senderAvatarEmoji || (msg.senderName || 'U').slice(0, 1).toUpperCase()}
                </div>

                <div className={`max-w-[82%] flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}>
                  <div className="flex items-center gap-1.5 text-[10px] text-zinc-400 mb-0.5">
                    <span className="font-bold text-zinc-300">{msg.senderName}</span>
                    <span>{formatMessageTime(msg.createdAt)}</span>
                  </div>

                  <div
                    className={`relative px-3 py-2 rounded-2xl text-xs leading-relaxed break-words ${
                      msg.deleted
                        ? 'bg-white/[0.03] text-zinc-500 italic border border-white/[0.05]'
                        : isOwn
                          ? 'bg-gradient-to-br from-[#FF124F]/30 to-[#FF7A00]/25 border border-[#FF333D]/35 text-white'
                          : 'bg-white/[0.07] border border-white/[0.08] text-zinc-100'
                    }`}
                  >
                    {msg.deleted ? t.watchTogether.messageDeleted : msg.text}
                  </div>

                  {/* Reactions + actions */}
                  {!msg.deleted && (
                    <div className="flex items-center flex-wrap gap-1 mt-1">
                      {reactionEntries.map(([emoji, users]) => {
                        const mine = participantId ? users.includes(participantId) : false;
                        return (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => toggleMessageReaction(msg.id, emoji)}
                            className={`px-1.5 py-0.5 rounded-full text-[11px] flex items-center gap-1 cursor-pointer ${
                              mine
                                ? 'bg-brand-ember/30 border border-brand-ember/50 text-white'
                                : 'bg-white/[0.06] border border-white/[0.08] text-zinc-300 hover:bg-white/[0.12]'
                            }`}
                          >
                            <span>{emoji}</span>
                            <span className="font-bold">{users.length}</span>
                          </button>
                        );
                      })}

                      <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setReactingMsgId(reactingMsgId === msg.id ? null : msg.id)}
                          className="px-1.5 py-0.5 rounded-full bg-white/[0.06] hover:bg-white/[0.14] text-[11px] text-zinc-300 cursor-pointer"
                          title="+"
                        >
                          +😊
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => deleteMessage(msg.id)}
                            title={t.watchTogether.deleteMsgTooltip}
                            aria-label={t.watchTogether.deleteMsgTooltip}
                            className="p-1 rounded-full bg-white/[0.06] hover:bg-red-500/30 text-zinc-400 hover:text-red-300 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {reactingMsgId === msg.id && !msg.deleted && (
                    <div className="flex items-center gap-1 mt-1 p-1 rounded-xl bg-black/70 border border-white/15">
                      {QUICK_REACTION_EMOJIS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => {
                            toggleMessageReaction(msg.id, emoji);
                            setReactingMsgId(null);
                          }}
                          className="w-6 h-6 rounded-lg hover:bg-white/15 flex items-center justify-center text-xs cursor-pointer"
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <form onSubmit={handleSend} className="flex items-center gap-2 pt-2.5 mt-2 border-t border-white/[0.07]">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t.watchTogether.chatPlaceholder}
          maxLength={1000}
          className="flex-1 min-w-0 px-3.5 py-2 rounded-2xl bg-black/45 border border-white/12 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-brand-ember/60"
        />
        <button
          type="submit"
          disabled={!text.trim() || sending}
          aria-label={t.watchTogether.sendBtn}
          title={t.watchTogether.sendBtn}
          className="p-2.5 rounded-2xl btn-ember text-white disabled:opacity-45 cursor-pointer shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
};

export const WatchTogetherParticipantsVoicePanel: React.FC = () => {
  const { t } = useTranslation();
  const {
    room,
    participantId,
    voiceJoined,
    voiceMuted,
    voiceDeafened,
    voiceError,
    peerVolumes,
    joinVoice,
    leaveVoice,
    toggleVoiceMute,
    toggleVoiceDeafen,
    setPeerVolume,
    kickParticipant,
    transferHost,
  } = useWatchTogetherStore();

  if (!room) return null;

  const isHost = room.hostId === participantId;
  const voiceCount = room.participants.filter((p) => p.voiceJoined).length;

  return (
    <div className="flex flex-col h-full min-h-0 space-y-3 overflow-y-auto pr-1">
      {/* Voice Chat Card */}
      <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/[0.08] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Mic className="w-4 h-4 text-brand-orange" />
            <span className="text-xs font-extrabold text-white">{t.watchTogether.voiceTitle}</span>
          </div>
          <span className="text-[11px] font-semibold text-zinc-400">
            {t.watchTogether.voiceActiveCount.replace('{count}', String(voiceCount))}
          </span>
        </div>

        {!room.settings.voiceEnabled ? (
          <p className="text-xs text-zinc-400">{t.watchTogether.voiceDisabledByHost}</p>
        ) : (
          <>
            <div className="flex items-center flex-wrap gap-2">
              {!voiceJoined ? (
                <button
                  type="button"
                  onClick={() => joinVoice()}
                  className="px-3.5 py-2 rounded-xl btn-ember text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <PhoneCall className="w-3.5 h-3.5" />
                  <span>{t.watchTogether.voiceJoinBtn}</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => leaveVoice()}
                    className="px-3 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/35 border border-red-500/40 text-xs font-bold text-red-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    <PhoneOff className="w-3.5 h-3.5" />
                    <span>{t.watchTogether.voiceLeaveBtn}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleVoiceMute()}
                    title={voiceMuted ? t.watchTogether.voiceUnmuteBtn : t.watchTogether.voiceMuteBtn}
                    className={`p-2 rounded-xl border text-xs font-bold cursor-pointer ${
                      voiceMuted
                        ? 'bg-amber-500/25 border-amber-400/40 text-amber-200'
                        : 'bg-white/[0.07] border-white/12 text-white hover:bg-white/[0.14]'
                    }`}
                  >
                    {voiceMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleVoiceDeafen()}
                    title={voiceDeafened ? t.watchTogether.voiceUndeafenBtn : t.watchTogether.voiceDeafenBtn}
                    className={`p-2 rounded-xl border text-xs font-bold cursor-pointer ${
                      voiceDeafened
                        ? 'bg-red-500/25 border-red-400/40 text-red-200'
                        : 'bg-white/[0.07] border-white/12 text-white hover:bg-white/[0.14]'
                    }`}
                  >
                    {voiceDeafened ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                </>
              )}
            </div>
            {voiceError && <p className="text-[11px] text-amber-300">{voiceError}</p>}
          </>
        )}
      </div>

      {/* Participants list */}
      <div className="space-y-2">
        {room.participants.map((p) => {
          const isMe = p.id === participantId;
          const vol = peerVolumes[p.id] ?? 1;
          return (
            <div
              key={p.id}
              className="p-2.5 rounded-2xl bg-white/[0.04] border border-white/[0.07] space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-8 h-8 rounded-xl flex items-center justify-center text-xs font-bold text-white shrink-0 relative"
                    style={{ background: p.avatarColor || '#FF333D' }}
                  >
                    {p.avatarEmoji || p.name.slice(0, 1).toUpperCase()}
                    {p.voiceJoined && (
                      <span
                        className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full flex items-center justify-center border border-[#140E12] ${
                          p.voiceMuted ? 'bg-amber-500' : 'bg-emerald-500'
                        }`}
                      >
                        {p.voiceMuted ? (
                          <MicOff className="w-2 h-2 text-black" />
                        ) : (
                          <Mic className="w-2 h-2 text-black" />
                        )}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-white truncate">
                      <span className="truncate">{p.name}</span>
                      {p.isHost && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[9px] font-extrabold shrink-0">
                          <Crown className="w-2.5 h-2.5" />
                          {t.watchTogether.hostBadge}
                        </span>
                      )}
                      {isMe && (
                        <span className="px-1.5 py-0.5 rounded-full bg-white/10 text-zinc-300 text-[9px] font-bold shrink-0">
                          {t.watchTogether.youBadge}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-[10px] text-zinc-400 mt-0.5">
                      <span className="inline-flex items-center gap-1">
                        {p.platform === 'android' ? (
                          <Smartphone className="w-3 h-3" />
                        ) : p.platform === 'windows' ? (
                          <Monitor className="w-3 h-3" />
                        ) : (
                          <Globe className="w-3 h-3" />
                        )}
                        {p.platform}
                      </span>
                      {p.buffering && (
                        <span className="inline-flex items-center gap-1 text-amber-300">
                          <Loader2 className="w-2.5 h-2.5 animate-spin" />
                          {t.watchTogether.bufferingBadge}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {isHost && !isMe && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => transferHost(p.id)}
                      title={t.watchTogether.makeHostBtn}
                      aria-label={t.watchTogether.makeHostBtn}
                      className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-amber-500/25 text-zinc-400 hover:text-amber-300 cursor-pointer"
                    >
                      <Shield className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => kickParticipant(p.id)}
                      title={t.watchTogether.kickBtn}
                      aria-label={t.watchTogether.kickBtn}
                      className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-red-500/25 text-zinc-400 hover:text-red-300 cursor-pointer"
                    >
                      <UserMinus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {/* Per-participant volume slider when both are in voice */}
              {voiceJoined && p.voiceJoined && !isMe && (
                <div className="flex items-center gap-2 pt-1 border-t border-white/[0.06]">
                  <Volume2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={vol}
                    onChange={(e) => setPeerVolume(p.id, Number(e.target.value))}
                    aria-label={t.watchTogether.voiceVolumeLabel}
                    className="ember-range flex-1 h-1.5"
                  />
                  <span className="text-[10px] font-mono text-zinc-400 w-9 text-right">
                    {Math.round(vol * 100)}%
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const WatchTogetherQueuePanel: React.FC<{ onOpenCatalogForQueue: () => void }> = ({
  onOpenCatalogForQueue,
}) => {
  const { t } = useTranslation();
  const { room, participantId, canControlPlayback, toggleQueueVote, removeFromQueue, playFromQueue } =
    useWatchTogetherStore();

  if (!room) return null;
  const canControl = canControlPlayback();

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-between gap-2 pb-2.5 mb-2 border-b border-white/[0.07]">
        <span className="text-xs font-extrabold text-zinc-300">
          {t.watchTogether.queueTab} ({room.queue.length})
        </span>
        <button
          type="button"
          onClick={onOpenCatalogForQueue}
          className="px-3 py-1.5 rounded-xl btn-ember text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{t.watchTogether.queueAddBtn}</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto space-y-2 pr-1 min-h-0">
        {room.queue.length === 0 ? (
          <div className="text-center text-xs text-zinc-500 py-8">{t.watchTogether.queueEmpty}</div>
        ) : (
          room.queue.map((item) => {
            const voted = participantId ? item.votes.includes(participantId) : false;
            const canRemove = canControl || item.addedBy === participantId;
            return (
              <div
                key={item.id}
                className="flex items-center gap-2.5 p-2 rounded-2xl bg-white/[0.04] border border-white/[0.07]"
              >
                {item.media.poster ? (
                  <img
                    src={item.media.poster}
                    alt={item.media.title}
                    className="w-10 h-14 rounded-xl object-cover shrink-0 bg-black/40"
                  />
                ) : (
                  <div className="w-10 h-14 rounded-xl bg-white/[0.06] flex items-center justify-center shrink-0">
                    <Film className="w-4 h-4 text-zinc-500" />
                  </div>
                )}

                <div className="flex-1 min-w-0">
                  <div className="text-xs font-bold text-white truncate">{item.media.title}</div>
                  <div className="text-[10px] text-zinc-400 truncate mt-0.5">
                    {t.watchTogether.queueAddedBy.replace('{name}', item.addedByName)}
                    {item.media.year ? ` · ${item.media.year}` : ''}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => toggleQueueVote(item.id)}
                    title={t.watchTogether.queueVoteTooltip}
                    className={`px-2 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer ${
                      voted
                        ? 'bg-brand-ember/30 border border-brand-ember/50 text-white'
                        : 'bg-white/[0.06] hover:bg-white/[0.14] text-zinc-300'
                    }`}
                  >
                    <ThumbsUp className="w-3 h-3" />
                    <span>{item.votes.length}</span>
                  </button>
                  {canControl && (
                    <button
                      type="button"
                      onClick={() => playFromQueue(item.id)}
                      title={t.watchTogether.queuePlayNow}
                      className="p-1.5 rounded-xl btn-ember text-white cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {canRemove && (
                    <button
                      type="button"
                      onClick={() => removeFromQueue(item.id)}
                      title={t.watchTogether.queueRemoveTooltip}
                      className="p-1.5 rounded-xl bg-white/[0.06] hover:bg-red-500/25 text-zinc-400 hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
