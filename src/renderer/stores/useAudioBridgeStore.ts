import { create } from 'zustand';
import {
  AUDIO_BRIDGE_HEARTBEAT_MS,
  AUDIO_BRIDGE_TARGET_SAMPLE_RATE,
  AudioBridgeDirection,
  AudioBridgeRole,
  AudioPullResponse,
  decodePcm16Base64ToFloat32,
  encodeFloat32ToPcm16Base64,
  getExpectedReceiverRole,
  isAudioBufferSilent,
  mixStereoToMono,
} from '../../shared/audioBridge';
import { isCapacitorNative } from '../../shared/platform';

interface AudioKeepAliveNativePlugin {
  start(options: { title?: string; text?: string }): Promise<{ ok?: boolean; error?: string }>;
  update(options: { title?: string; text?: string }): Promise<{ ok?: boolean; error?: string }>;
  stop(): Promise<{ ok?: boolean; error?: string }>;
}

const NATIVE_KEEP_ALIVE_RETRY_COOLDOWN_MS = 15_000;

/**
 * Performs low-latency LAN requests for Wi-Fi Audio Bridge.
 * On Capacitor Android, prefers Chromium's unpatched `CapacitorWebFetch` so 7s long-polling
 * `/api/audio/pull` supports real `AbortController` cancellation and 10-20/s `/api/audio/push`
 * skips the Capacitor JS-to-Java bridge, falling back to patched `fetch` on network errors.
 */
export async function bridgeFetch(input: string, init?: RequestInit): Promise<Response> {
  const win = typeof window !== 'undefined' ? (window as any) : null;
  const webFetch: typeof fetch | undefined =
    win && typeof win.CapacitorWebFetch === 'function' ? win.CapacitorWebFetch : undefined;

  if (isCapacitorNative() && webFetch) {
    try {
      return await webFetch.call(win, input, init);
    } catch (err: any) {
      if (err?.name === 'AbortError' || init?.signal?.aborted) {
        throw err;
      }
    }
  }
  return await fetch(input, init);
}
let audioKeepAlivePluginPromise: Promise<AudioKeepAliveNativePlugin | null> | null = null;
let nativeKeepAliveActive = false;
let nativeKeepAliveTitle = '';
let nativeKeepAliveText = '';
let nativeKeepAliveOpSeq = 0;
let nativeKeepAliveRetryAfter = 0;
let nativeKeepAliveFailedKey = '';

function getAudioKeepAlivePlugin(): Promise<AudioKeepAliveNativePlugin | null> {
  if (!isCapacitorNative()) return Promise.resolve(null);
  const existing = (window as any)?.Capacitor?.Plugins?.AudioKeepAlive;
  if (existing && typeof existing.start === 'function' && typeof existing.stop === 'function') {
    return Promise.resolve(existing as AudioKeepAliveNativePlugin);
  }
  if (!audioKeepAlivePluginPromise) {
    audioKeepAlivePluginPromise = import('@capacitor/core')
      .then(({ registerPlugin }) => registerPlugin<AudioKeepAliveNativePlugin>('AudioKeepAlive'))
      .catch(() => null);
  }
  return audioKeepAlivePluginPromise;
}

function formatKeepAliveText(direction?: AudioBridgeDirection): string {
  if (direction === 'pc-to-android') return 'Wi-Fi Audio: PC -> Android';
  if (direction === 'android-to-pc') return 'Wi-Fi Audio: Android -> PC';
  return 'Wi-Fi Audio Bridge';
}

function syncNativeAudioKeepAlive(
  active: boolean,
  title?: string,
  direction?: AudioBridgeDirection,
  forceRetry = false
): void {
  if (!isCapacitorNative()) return;

  if (active) {
    const notifTitle = (title || '').trim() || 'HDREZKA';
    const notifText = formatKeepAliveText(direction);
    const metaKey = `${notifTitle}|${notifText}`;
    if (
      nativeKeepAliveActive &&
      notifTitle === nativeKeepAliveTitle &&
      notifText === nativeKeepAliveText
    ) {
      return;
    }
    // Avoid spamming startForegroundService() on every audio chunk when Android 12+ denied background start
    if (
      !nativeKeepAliveActive &&
      !forceRetry &&
      metaKey === nativeKeepAliveFailedKey &&
      Date.now() < nativeKeepAliveRetryAfter
    ) {
      return;
    }
    const wasActive = nativeKeepAliveActive;
    nativeKeepAliveActive = true;
    nativeKeepAliveTitle = notifTitle;
    nativeKeepAliveText = notifText;
    nativeKeepAliveRetryAfter = 0;
    nativeKeepAliveFailedKey = '';
    const seq = ++nativeKeepAliveOpSeq;

    getAudioKeepAlivePlugin()
      .then((plugin) => {
        if (!plugin || seq !== nativeKeepAliveOpSeq) return;
        const call = wasActive
          ? plugin.update({ title: notifTitle, text: notifText })
          : plugin.start({ title: notifTitle, text: notifText });
        return call.then((res) => {
          if (seq === nativeKeepAliveOpSeq && res && res.ok === false) {
            nativeKeepAliveActive = false;
            nativeKeepAliveTitle = '';
            nativeKeepAliveText = '';
            nativeKeepAliveFailedKey = metaKey;
            nativeKeepAliveRetryAfter = Date.now() + NATIVE_KEEP_ALIVE_RETRY_COOLDOWN_MS;
          }
        });
      })
      .catch(() => {
        if (seq === nativeKeepAliveOpSeq) {
          nativeKeepAliveActive = false;
          nativeKeepAliveTitle = '';
          nativeKeepAliveText = '';
          nativeKeepAliveFailedKey = metaKey;
          nativeKeepAliveRetryAfter = Date.now() + NATIVE_KEEP_ALIVE_RETRY_COOLDOWN_MS;
        }
      });
  } else {
    nativeKeepAliveRetryAfter = 0;
    nativeKeepAliveFailedKey = '';
    if (!nativeKeepAliveActive) return;
    nativeKeepAliveActive = false;
    nativeKeepAliveTitle = '';
    nativeKeepAliveText = '';
    const seq = ++nativeKeepAliveOpSeq;
    getAudioKeepAlivePlugin()
      .then((plugin) => {
        if (!plugin || seq !== nativeKeepAliveOpSeq) return;
        return plugin.stop();
      })
      .catch(() => {});
  }
}

interface MediaCaptureRig {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  localGain: GainNode;
  processor: ScriptProcessorNode;
  silentSink: GainNode;
  onAudio: ((mono: Float32Array, sampleRate: number) => void) | null;
}

const captureRigMap = new WeakMap<HTMLMediaElement, MediaCaptureRig>();

function getOrCreateCaptureRig(videoEl: HTMLMediaElement): MediaCaptureRig {
  const existing = captureRigMap.get(videoEl);
  if (existing) return existing;

  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
  const ctx: AudioContext = new AudioCtx();
  const source = ctx.createMediaElementSource(videoEl);
  const localGain = ctx.createGain();
  localGain.gain.value = 1;
  source.connect(localGain);
  localGain.connect(ctx.destination);

  // ScriptProcessorNode keeps universal compatibility across Electron & Android WebView without separate Worklet file bundling
  const processor = ctx.createScriptProcessor(4096, 2, 1);
  const silentSink = ctx.createGain();
  silentSink.gain.value = 0;

  source.connect(processor);
  processor.connect(silentSink);
  silentSink.connect(ctx.destination);

  const rig: MediaCaptureRig = {
    ctx,
    source,
    localGain,
    processor,
    silentSink,
    onAudio: null,
  };

  processor.onaudioprocess = (event) => {
    if (!rig.onAudio) return;
    const ch0 = event.inputBuffer.getChannelData(0);
    const ch1 = event.inputBuffer.numberOfChannels > 1 ? event.inputBuffer.getChannelData(1) : null;
    const mono = mixStereoToMono(ch0, ch1);
    rig.onAudio(mono, event.inputBuffer.sampleRate || ctx.sampleRate || 48000);
  };

  captureRigMap.set(videoEl, rig);
  return rig;
}

function updateMediaSession(
  active: boolean,
  title?: string,
  direction?: AudioBridgeDirection,
  forceRetry = false
): void {
  syncNativeAudioKeepAlive(active, title, direction, forceRetry);
  try {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (active) {
      if (typeof (window as any).MediaMetadata === 'function') {
        navigator.mediaSession.metadata = new (window as any).MediaMetadata({
          title: title || 'HDREZKA Wi-Fi Audio',
          artist: 'HDREZKA',
        });
      }
      navigator.mediaSession.playbackState = 'playing';
    } else {
      navigator.mediaSession.playbackState = 'none';
    }
  } catch {}
}

export interface AudioBridgeStoreState {
  role: AudioBridgeRole;
  baseUrl: string;
  pin: string;
  deviceName: string;
  configured: boolean;
  pcOnline: boolean;
  androidOnline: boolean;
  peerOnline: boolean;
  peerName: string;
  activeDirection: AudioBridgeDirection;
  isSending: boolean;
  isReceiving: boolean;
  activeTitle: string;
  receiverVolume: number;
  needsAudioUnlock: boolean;
  error: string | null;

  startService: () => void;
  stopService: () => void;
  refreshConfig: () => Promise<void>;
  unlockReceiverAudio: () => Promise<void>;
  setReceiverVolume: (vol: number) => void;
  updateActiveTitle: (title: string) => void;
  startTransferFromVideo: (
    videoEl: HTMLVideoElement | null,
    title?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  stopTransfer: () => Promise<void>;
}

let serviceRunning = false;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let pullAbortController: AbortController | null = null;
let visibilityHandler: (() => void) | null = null;
let lastSeq = 0;
let consecutiveHeartbeatErrors = 0;

let receiverCtx: AudioContext | null = null;
let receiverGain: GainNode | null = null;
let nextPlayTime = 0;

let activeRig: MediaCaptureRig | null = null;
let pushQueueInFlight = false;
let pendingSamples: Float32Array[] = [];
let pendingSampleRate = 48000;

function ensureReceiverContext(volume: number): { ctx: AudioContext; gain: GainNode } | null {
  try {
    if (!receiverCtx || receiverCtx.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return null;
      receiverCtx = new AudioCtx();
      receiverGain = receiverCtx.createGain();
      receiverGain.gain.value = volume;
      receiverGain.connect(receiverCtx.destination);
      nextPlayTime = 0;
    }
    return { ctx: receiverCtx, gain: receiverGain! };
  } catch {
    return null;
  }
}

function scheduleIncomingAudio(pcmB64: string, sampleRate: number, volume: number): boolean {
  const samples = decodePcm16Base64ToFloat32(pcmB64);
  if (samples.length === 0) return true;
  const pair = ensureReceiverContext(volume);
  if (!pair) return false;
  const { ctx, gain } = pair;
  gain.gain.value = volume;

  if (ctx.state !== 'running') {
    ctx.resume().catch(() => {});
    return false;
  }

  try {
    const buf = ctx.createBuffer(1, samples.length, sampleRate || AUDIO_BRIDGE_TARGET_SAMPLE_RATE);
    buf.getChannelData(0).set(samples);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(gain);

    const now = ctx.currentTime;
    // Clamp drift so audio stays tight (~50-250ms) and never falls seconds behind
    if (nextPlayTime < now + 0.015 || nextPlayTime > now + 0.45) {
      nextPlayTime = now + 0.05;
    }
    src.start(nextPlayTime);
    nextPlayTime += buf.duration;
  } catch {}
  return true;
}

function detachActiveSenderRig(): void {
  if (activeRig) {
    activeRig.onAudio = null;
    try {
      activeRig.localGain.gain.value = 1;
    } catch {}
    activeRig = null;
  }
  pendingSamples = [];
  pushQueueInFlight = false;
}

export const useAudioBridgeStore = create<AudioBridgeStoreState>((set, get) => ({
  role: 'pc',
  baseUrl: '',
  pin: '',
  deviceName: '',
  configured: false,
  pcOnline: false,
  androidOnline: false,
  peerOnline: false,
  peerName: '',
  activeDirection: 'off',
  isSending: false,
  isReceiving: false,
  activeTitle: '',
  receiverVolume: 1.0,
  needsAudioUnlock: false,
  error: null,

  refreshConfig: async () => {
    if (!window.api?.getAudioBridgeInfo) return;
    try {
      const info = await window.api.getAudioBridgeInfo();
      const configured = Boolean(info?.baseUrl && info?.lanServerRunning);
      set({
        role: info.role,
        baseUrl: (info.baseUrl || '').replace(/\/+$/, ''),
        pin: info.pin || '',
        deviceName: info.deviceName || (info.role === 'pc' ? 'Windows PC' : 'Android'),
        configured,
      });
    } catch {}
  },

  unlockReceiverAudio: async () => {
    if (receiverCtx && receiverCtx.state === 'running' && !get().needsAudioUnlock) {
      return;
    }
    const pair = ensureReceiverContext(get().receiverVolume);
    if (!pair) return;
    try {
      await pair.ctx.resume();
      if (pair.ctx.state === 'running') {
        nextPlayTime = 0;
        set({ needsAudioUnlock: false });
      }
    } catch {}
  },

  setReceiverVolume: (vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol));
    set({ receiverVolume: clamped });
    if (receiverGain) {
      receiverGain.gain.value = clamped;
    }
  },

  updateActiveTitle: (title: string) => {
    const clean = (title || '').trim();
    if (!clean) return;
    if (get().isSending && get().activeTitle !== clean) {
      set({ activeTitle: clean });
      updateMediaSession(true, clean, get().activeDirection);
    }
  },

  startTransferFromVideo: async (videoEl, title) => {
    await get().refreshConfig();
    const st = get();
    if (!st.configured || !st.baseUrl) {
      set({ error: 'not_configured' });
      return { ok: false, error: 'not_configured' };
    }
    if (!videoEl) {
      set({ error: 'no_video' });
      return { ok: false, error: 'no_video' };
    }

    const direction: Exclude<AudioBridgeDirection, 'off'> =
      st.role === 'pc' ? 'pc-to-android' : 'android-to-pc';

    try {
      const res = await bridgeFetch(`${st.baseUrl}/api/audio/control`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Sync-Pin': st.pin,
        },
        body: JSON.stringify({
          direction,
          title: title || '',
          role: st.role,
          deviceName: st.deviceName,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        const errCode = data?.error || (res.status === 409 ? 'peer_offline' : 'control_failed');
        set({
          error: errCode,
          peerOnline: false,
          pcOnline: Boolean(data?.status?.pcOnline),
          androidOnline: Boolean(data?.status?.androidOnline),
        });
        return { ok: false, error: errCode };
      }

      detachActiveSenderRig();
      const rig = getOrCreateCaptureRig(videoEl);
      if (rig.ctx.state === 'suspended') {
        await rig.ctx.resume().catch(() => {});
      }
      // Silence local device speakers without setting videoEl.muted=true (which silences MediaElementAudioSourceNode)
      rig.localGain.gain.value = 0;
      activeRig = rig;

      const flushPending = async () => {
        if (pushQueueInFlight || pendingSamples.length === 0) return;
        const live = get();
        if (!live.isSending || !live.baseUrl) {
          pendingSamples = [];
          return;
        }
        pushQueueInFlight = true;
        const batch = pendingSamples.splice(0, pendingSamples.length);
        const totalLen = batch.reduce((sum, arr) => sum + arr.length, 0);
        const merged = new Float32Array(totalLen);
        let offset = 0;
        for (const chunk of batch) {
          merged.set(chunk, offset);
          offset += chunk.length;
        }

        // Skip silent chunks (e.g. while video is paused) — heartbeat keeps peers online
        if (isAudioBufferSilent(merged)) {
          pushQueueInFlight = false;
          return;
        }

        const encoded = encodeFloat32ToPcm16Base64(
          merged,
          pendingSampleRate,
          AUDIO_BRIDGE_TARGET_SAMPLE_RATE
        );

        try {
          const pushRes = await bridgeFetch(`${live.baseUrl}/api/audio/push`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Sync-Pin': live.pin,
            },
            body: JSON.stringify({
              direction,
              sampleRate: encoded.sampleRate,
              channels: 1,
              pcmB64: encoded.pcmB64,
              title: live.activeTitle || title || '',
            }),
          });
          if (pushRes.status === 409) {
            const errData = await pushRes.json().catch(() => ({}));
            const stoppedByPeer = errData?.error === 'transfer_stopped';
            // Peer stopped transfer or went offline -> restore local audio immediately
            detachActiveSenderRig();
            updateMediaSession(false);
            set({
              isSending: false,
              activeDirection: 'off',
              activeTitle: '',
              ...(stoppedByPeer
                ? { error: null }
                : { peerOnline: false, error: 'peer_offline' }),
            });
          }
        } catch {
          // Transient Wi-Fi blip; next chunk retries (heartbeat detects sustained disconnect)
        } finally {
          pushQueueInFlight = false;
        }
      };

      rig.onAudio = (mono, sr) => {
        pendingSampleRate = sr;
        // Clone because onaudioprocess reuses underlying AudioBuffer memory
        const copy = new Float32Array(mono.length);
        copy.set(mono);
        pendingSamples.push(copy);
        // Keep queue bounded if network stalls
        if (pendingSamples.length > 6) {
          pendingSamples.splice(0, pendingSamples.length - 2);
        }
        flushPending();
      };

      updateMediaSession(true, title, direction, true);
      set({
        isSending: true,
        isReceiving: false,
        activeDirection: direction,
        activeTitle: title || '',
        peerOnline: true,
        pcOnline: true,
        androidOnline: true,
        error: null,
      });

      return { ok: true };
    } catch (err: any) {
      detachActiveSenderRig();
      set({ error: err?.message || 'network_error' });
      return { ok: false, error: err?.message || 'network_error' };
    }
  },

  stopTransfer: async () => {
    const st = get();
    detachActiveSenderRig();
    nextPlayTime = 0;
    updateMediaSession(false);
    set({
      isSending: false,
      isReceiving: false,
      activeDirection: 'off',
      activeTitle: '',
      needsAudioUnlock: false,
      error: null,
    });
    if (st.baseUrl) {
      try {
        await bridgeFetch(`${st.baseUrl}/api/audio/control`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Sync-Pin': st.pin,
          },
          body: JSON.stringify({
            direction: 'off',
            role: st.role,
            deviceName: st.deviceName,
          }),
        });
      } catch {}
    }
  },

  startService: () => {
    if (serviceRunning) return;
    serviceRunning = true;
    consecutiveHeartbeatErrors = 0;

    const sendHeartbeat = async () => {
      await get().refreshConfig();
      const st = get();
      if (!st.configured || !st.baseUrl) {
        if (st.isSending || st.isReceiving) {
          detachActiveSenderRig();
          nextPlayTime = 0;
          updateMediaSession(false);
        }
        set({
          pcOnline: false,
          androidOnline: false,
          peerOnline: false,
          isSending: false,
          isReceiving: false,
          activeDirection: 'off',
          activeTitle: '',
        });
        return;
      }
      try {
        const res = await bridgeFetch(`${st.baseUrl}/api/audio/presence`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Sync-Pin': st.pin,
          },
          body: JSON.stringify({
            role: st.role,
            deviceName: st.deviceName,
          }),
        });
        if (!res.ok) return;
        consecutiveHeartbeatErrors = 0;
        const status = await res.json();
        const peerOnline = st.role === 'pc' ? Boolean(status.androidOnline) : Boolean(status.pcOnline);
        const peerName = st.role === 'pc' ? status.androidName || 'Android' : status.pcName || 'Windows PC';
        const expectedReceiver = getExpectedReceiverRole(status.activeDirection);
        const nowReceiving = expectedReceiver === st.role && peerOnline;

        // If we were sending and remote stopped or disconnected, restore local speakers
        if (st.isSending && (status.activeDirection === 'off' || !peerOnline)) {
          detachActiveSenderRig();
          updateMediaSession(false);
          set({
            isSending: false,
            activeDirection: 'off',
            activeTitle: '',
            pcOnline: Boolean(status.pcOnline),
            androidOnline: Boolean(status.androidOnline),
            peerOnline,
            peerName,
          });
          return;
        }

        if (st.isReceiving && !nowReceiving) {
          nextPlayTime = 0;
          updateMediaSession(false);
        } else if (nowReceiving) {
          updateMediaSession(true, status.title || '', status.activeDirection);
        }

        set({
          pcOnline: Boolean(status.pcOnline),
          androidOnline: Boolean(status.androidOnline),
          peerOnline,
          peerName,
          activeDirection: status.activeDirection || 'off',
          activeTitle: status.title || (st.isSending ? st.activeTitle : ''),
          isReceiving: nowReceiving,
        });
      } catch {
        consecutiveHeartbeatErrors += 1;
        // If LAN host went unreachable (e.g. PC closed while Android was sending), restore local speakers!
        if (consecutiveHeartbeatErrors >= 3 && (get().isSending || get().isReceiving)) {
          detachActiveSenderRig();
          nextPlayTime = 0;
          updateMediaSession(false);
          set({
            pcOnline: false,
            androidOnline: false,
            peerOnline: false,
            isSending: false,
            isReceiving: false,
            activeDirection: 'off',
            activeTitle: '',
            error: 'peer_offline',
          });
        } else {
          set({ peerOnline: false });
        }
      }
    };

    const runPullLoop = async () => {
      while (serviceRunning) {
        const st = get();
        if (!st.configured || !st.baseUrl || st.isSending) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        try {
          pullAbortController = new AbortController();
          const url = `${st.baseUrl}/api/audio/pull?since=${lastSeq}&role=${st.role}&timeout=7000`;
          const res = await bridgeFetch(url, {
            method: 'GET',
            headers: { 'X-Sync-Pin': st.pin },
            signal: pullAbortController.signal,
          });
          if (!res.ok) {
            await new Promise((r) => setTimeout(r, 2500));
            continue;
          }
          const data = (await res.json()) as AudioPullResponse;
          // Handle PC LAN server restart where hub streamSeq resets to 0
          if (typeof data.streamSeq === 'number' && data.streamSeq < lastSeq) {
            lastSeq = data.streamSeq;
          }
          const expectedReceiver = getExpectedReceiverRole(data.activeDirection);
          const receiving = expectedReceiver === st.role && data.peerOnline;

          if (data.chunks && data.chunks.length > 0 && receiving) {
            let unlocked = true;
            for (const chunk of data.chunks) {
              if (chunk.seq > lastSeq) lastSeq = chunk.seq;
              unlocked = scheduleIncomingAudio(
                chunk.pcmB64,
                chunk.sampleRate,
                get().receiverVolume
              );
            }
            updateMediaSession(true, data.title, data.activeDirection);
            set({
              isReceiving: true,
              activeDirection: data.activeDirection,
              activeTitle: data.title || '',
              peerOnline: data.peerOnline,
              peerName: data.peerName || st.peerName,
              needsAudioUnlock: !unlocked,
              error: null,
            });
          } else {
            if (!receiving) {
              lastSeq = typeof data.streamSeq === 'number' ? data.streamSeq : 0;
            }
            if (get().isReceiving && !receiving) {
              nextPlayTime = 0;
              updateMediaSession(false);
              set({
                isReceiving: false,
                activeDirection: data.activeDirection || 'off',
                activeTitle: '',
                needsAudioUnlock: false,
              });
            }
          }
        } catch {
          if (!serviceRunning) break;
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
    };

    sendHeartbeat();
    heartbeatTimer = setInterval(sendHeartbeat, AUDIO_BRIDGE_HEARTBEAT_MS);
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      visibilityHandler = () => {
        if (document.visibilityState === 'visible') {
          const live = get();
          if (live.isSending || live.isReceiving) {
            updateMediaSession(true, live.activeTitle, live.activeDirection, true);
          }
        }
      };
      document.addEventListener('visibilitychange', visibilityHandler);
    }
    runPullLoop();
  },

  stopService: () => {
    serviceRunning = false;
    lastSeq = 0;
    nextPlayTime = 0;
    consecutiveHeartbeatErrors = 0;
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (visibilityHandler && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', visibilityHandler);
      visibilityHandler = null;
    }
    if (pullAbortController) {
      try {
        pullAbortController.abort();
      } catch {}
      pullAbortController = null;
    }
    detachActiveSenderRig();
    updateMediaSession(false);
  },
}));
