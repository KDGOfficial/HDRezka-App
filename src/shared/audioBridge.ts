export type AudioBridgeRole = 'pc' | 'android';
export type AudioBridgeDirection = 'off' | 'pc-to-android' | 'android-to-pc';

export const AUDIO_BRIDGE_TARGET_SAMPLE_RATE = 24000;
export const AUDIO_BRIDGE_PEER_TTL_MS = 12000;
export const AUDIO_BRIDGE_HEARTBEAT_MS = 3500;
export const AUDIO_BRIDGE_MAX_BUFFERED_CHUNKS = 40;

export interface AudioChunkPacket {
  seq: number;
  direction: Exclude<AudioBridgeDirection, 'off'>;
  sampleRate: number;
  channels: number;
  pcmB64: string;
  ts: number;
  title?: string;
}

export interface AudioBridgeStatusResponse {
  pcOnline: boolean;
  androidOnline: boolean;
  pcName?: string;
  androidName?: string;
  pcLastSeenAt?: number;
  androidLastSeenAt?: number;
  activeDirection: AudioBridgeDirection;
  title?: string;
  streamSeq: number;
}

export interface AudioPullResponse {
  activeDirection: AudioBridgeDirection;
  peerOnline: boolean;
  peerName?: string;
  title?: string;
  streamSeq: number;
  chunks: AudioChunkPacket[];
}

export function isPeerOnline(lastSeenAt?: number, now = Date.now()): boolean {
  if (!lastSeenAt || !Number.isFinite(lastSeenAt)) return false;
  return now - lastSeenAt <= AUDIO_BRIDGE_PEER_TTL_MS;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  if (!b64) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Downsamples Float32 PCM samples from inputSampleRate to targetSampleRate
 * using linear interpolation, and encodes to little-endian Int16 base64.
 */
export function encodeFloat32ToPcm16Base64(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate = AUDIO_BRIDGE_TARGET_SAMPLE_RATE
): { pcmB64: string; sampleRate: number; sampleCount: number } {
  if (!input || input.length === 0) {
    return { pcmB64: '', sampleRate: targetSampleRate, sampleCount: 0 };
  }
  const srcRate = inputSampleRate > 0 ? inputSampleRate : targetSampleRate;
  const dstRate = Math.min(srcRate, targetSampleRate > 0 ? targetSampleRate : srcRate);
  const ratio = srcRate / dstRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const int16 = new Int16Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] || 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] || 0;
    const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    int16[i] = sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767);
  }

  const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
  return {
    pcmB64: bytesToBase64(bytes),
    sampleRate: dstRate,
    sampleCount: outLength,
  };
}

/**
 * Decodes little-endian Int16 base64 PCM back into normalized Float32 samples [-1, 1].
 */
export function decodePcm16Base64ToFloat32(pcmB64: string): Float32Array {
  const bytes = base64ToBytes(pcmB64);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  if (sampleCount === 0) return new Float32Array(0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const val = view.getInt16(i * 2, true);
    out[i] = val / 32768;
  }
  return out;
}

export function mixStereoToMono(left: Float32Array, right?: Float32Array | null): Float32Array {
  if (!right || right.length !== left.length) return left;
  const mono = new Float32Array(left.length);
  for (let i = 0; i < left.length; i++) {
    mono[i] = (left[i] + right[i]) * 0.5;
  }
  return mono;
}

export function isAudioBufferSilent(samples: Float32Array, threshold = 0.0002): boolean {
  for (let i = 0; i < samples.length; i += 8) {
    if (Math.abs(samples[i]) > threshold) return false;
  }
  return true;
}

export function getExpectedSenderRole(direction: AudioBridgeDirection): AudioBridgeRole | null {
  if (direction === 'pc-to-android') return 'pc';
  if (direction === 'android-to-pc') return 'android';
  return null;
}

export function getExpectedReceiverRole(direction: AudioBridgeDirection): AudioBridgeRole | null {
  if (direction === 'pc-to-android') return 'android';
  if (direction === 'android-to-pc') return 'pc';
  return null;
}
