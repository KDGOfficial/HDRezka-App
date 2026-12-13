const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface MqttWillOptions {
  topic: string;
  payload: string;
  retain?: boolean;
}

export interface MqttConnectOptions {
  clientId?: string;
  keepAliveSec?: number;
  will?: MqttWillOptions;
  timeoutMs?: number;
}

export type MqttDecodedPacket =
  | { type: 'CONNACK'; returnCode: number }
  | { type: 'PUBLISH'; topic: string; payload: string; retain: boolean; qos: number }
  | { type: 'SUBACK'; packetId: number }
  | { type: 'UNSUBACK'; packetId: number }
  | { type: 'PINGRESP' }
  | { type: 'OTHER'; packetType: number };

export function encodeRemainingLength(length: number): number[] {
  const out: number[] = [];
  let x = Math.max(0, Math.floor(length));
  do {
    let encodedByte = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) encodedByte |= 0x80;
    out.push(encodedByte);
  } while (x > 0);
  return out;
}

export function decodeRemainingLength(
  buf: Uint8Array,
  offset: number
): { value: number; bytesRead: number } | null {
  let multiplier = 1;
  let value = 0;
  let bytesRead = 0;
  while (true) {
    if (offset + bytesRead >= buf.length) return null; // Need more bytes
    const encodedByte = buf[offset + bytesRead];
    bytesRead += 1;
    value += (encodedByte & 0x7f) * multiplier;
    if ((encodedByte & 0x80) === 0) break;
    multiplier *= 128;
    if (bytesRead >= 4) throw new Error('Malformed MQTT remaining length');
  }
  return { value, bytesRead };
}

function encodeUtf8String(str: string): Uint8Array {
  const bytes = textEncoder.encode(str);
  const out = new Uint8Array(2 + bytes.length);
  out[0] = (bytes.length >> 8) & 0xff;
  out[1] = bytes.length & 0xff;
  out.set(bytes, 2);
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

export function encodeMqttPacket(headerByte: number, body: Uint8Array): Uint8Array {
  const rem = encodeRemainingLength(body.length);
  const out = new Uint8Array(1 + rem.length + body.length);
  out[0] = headerByte & 0xff;
  out.set(rem, 1);
  out.set(body, 1 + rem.length);
  return out;
}

export function buildConnectPacket(opts: {
  clientId: string;
  keepAliveSec: number;
  will?: MqttWillOptions;
}): Uint8Array {
  const keepAlive = Math.max(5, Math.min(65535, Math.floor(opts.keepAliveSec)));
  let connectFlags = 0x02; // CleanSession
  if (opts.will) {
    connectFlags |= 0x04; // WillFlag
    if (opts.will.retain) connectFlags |= 0x20; // WillRetain
  }

  const varHeader = new Uint8Array([
    0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, // "MQTT"
    0x04, // Protocol level 4 (MQTT 3.1.1)
    connectFlags,
    (keepAlive >> 8) & 0xff,
    keepAlive & 0xff,
  ]);

  const payloadParts: Uint8Array[] = [encodeUtf8String(opts.clientId)];
  if (opts.will) {
    payloadParts.push(encodeUtf8String(opts.will.topic));
    payloadParts.push(encodeUtf8String(opts.will.payload));
  }
  return encodeMqttPacket(0x10, concatBytes([varHeader, ...payloadParts]));
}

export function buildPublishPacket(topic: string, payload: string, retain = false): Uint8Array {
  const header = 0x30 | (retain ? 0x01 : 0x00);
  const topicBytes = encodeUtf8String(topic);
  const payloadBytes = textEncoder.encode(payload);
  return encodeMqttPacket(header, concatBytes([topicBytes, payloadBytes]));
}

export function buildSubscribePacket(packetId: number, topic: string): Uint8Array {
  const header = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
  const filter = encodeUtf8String(topic);
  const qos = new Uint8Array([0x00]);
  return encodeMqttPacket(0x82, concatBytes([header, filter, qos]));
}

export function buildUnsubscribePacket(packetId: number, topic: string): Uint8Array {
  const header = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
  const filter = encodeUtf8String(topic);
  return encodeMqttPacket(0xa2, concatBytes([header, filter]));
}

export function buildPingReqPacket(): Uint8Array {
  return new Uint8Array([0xc0, 0x00]);
}

export function buildDisconnectPacket(): Uint8Array {
  return new Uint8Array([0xe0, 0x00]);
}

export function decodeMqttPackets(buffer: Uint8Array): {
  packets: MqttDecodedPacket[];
  rest: Uint8Array;
} {
  const packets: MqttDecodedPacket[] = [];
  let offset = 0;

  while (offset < buffer.length) {
    if (offset + 2 > buffer.length) break;
    const header = buffer[offset];
    const packetType = (header >> 4) & 0x0f;
    const rem = decodeRemainingLength(buffer, offset + 1);
    if (!rem) break;

    const frameStart = offset + 1 + rem.bytesRead;
    const frameEnd = frameStart + rem.value;
    if (frameEnd > buffer.length) break; // Incomplete frame

    const body = buffer.subarray(frameStart, frameEnd);
    offset = frameEnd;

    if (packetType === 2 && body.length >= 2) {
      packets.push({ type: 'CONNACK', returnCode: body[1] });
    } else if (packetType === 3 && body.length >= 2) {
      const topicLen = (body[0] << 8) | body[1];
      let pos = 2 + topicLen;
      const topic = textDecoder.decode(body.subarray(2, Math.min(pos, body.length)));
      const qos = (header >> 1) & 0x03;
      if (qos > 0) pos += 2; // Skip Packet Identifier for QoS 1/2
      const payload = pos <= body.length ? textDecoder.decode(body.subarray(pos)) : '';
      packets.push({
        type: 'PUBLISH',
        topic,
        payload,
        retain: Boolean(header & 0x01),
        qos,
      });
    } else if (packetType === 9 && body.length >= 2) {
      packets.push({ type: 'SUBACK', packetId: (body[0] << 8) | body[1] });
    } else if (packetType === 11 && body.length >= 2) {
      packets.push({ type: 'UNSUBACK', packetId: (body[0] << 8) | body[1] });
    } else if (packetType === 13) {
      packets.push({ type: 'PINGRESP' });
    } else {
      packets.push({ type: 'OTHER', packetType });
    }
  }

  return {
    packets,
    rest: offset < buffer.length ? buffer.slice(offset) : new Uint8Array(0),
  };
}

function makeClientId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `hdrezka_${rand}_${Date.now().toString(36).slice(-4)}`;
}

/**
 * Lightweight MQTT 3.1.1 over WebSocket client for browser / Electron renderer / Android WebView.
 */
export class MqttWsClient {
  private ws: WebSocket | null = null;
  private rxBuffer = new Uint8Array(0);
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private nextPacketId = 1;
  private messageHandlers = new Set<(topic: string, payload: string) => void>();
  private closeHandlers = new Set<() => void>();
  public connectedUrl: string | null = null;

  public isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN && this.connectedUrl !== null;
  }

  public onMessage(handler: (topic: string, payload: string) => void): () => void {
    this.messageHandlers.add(handler);
    return () => this.messageHandlers.delete(handler);
  }

  public onClose(handler: () => void): () => void {
    this.closeHandlers.add(handler);
    return () => this.closeHandlers.delete(handler);
  }

  public async connect(urls: readonly string[], opts?: MqttConnectOptions): Promise<string> {
    this.disconnect();
    const keepAliveSec = opts?.keepAliveSec ?? 25;
    const clientId = opts?.clientId || makeClientId();
    const timeoutMs = opts?.timeoutMs ?? 6000;

    let lastErr: Error | null = null;
    for (const url of urls) {
      try {
        const connected = await this.connectSingle(url, {
          clientId,
          keepAliveSec,
          will: opts?.will,
          timeoutMs,
        });
        this.connectedUrl = connected;
        return connected;
      } catch (err: any) {
        lastErr = err instanceof Error ? err : new Error(String(err || 'connect_failed'));
      }
    }
    throw lastErr || new Error('all_brokers_failed');
  }

  private connectSingle(
    url: string,
    opts: { clientId: string; keepAliveSec: number; will?: MqttWillOptions; timeoutMs: number }
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let ws: WebSocket;
      try {
        ws = new WebSocket(url, ['mqtt']);
        ws.binaryType = 'arraybuffer';
      } catch (err) {
        reject(err);
        return;
      }

      this.ws = ws;
      this.rxBuffer = new Uint8Array(0);

      const fail = (reason: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.ws === ws) this.ws = null;
        try {
          ws.close();
        } catch {}
        reject(new Error(reason));
      };

      const timer = setTimeout(() => fail('mqtt_connect_timeout'), opts.timeoutMs);

      ws.onopen = () => {
        try {
          ws.send(buildConnectPacket(opts));
        } catch (err: any) {
          fail(err?.message || 'mqtt_send_connect_failed');
        }
      };

      ws.onmessage = (event) => {
        const chunk =
          event.data instanceof ArrayBuffer
            ? new Uint8Array(event.data)
            : event.data instanceof Uint8Array
              ? event.data
              : null;
        if (!chunk) return;

        this.rxBuffer = this.rxBuffer.length > 0 ? concatBytes([this.rxBuffer, chunk]) : chunk;
        let decoded: { packets: MqttDecodedPacket[]; rest: Uint8Array };
        try {
          decoded = decodeMqttPackets(this.rxBuffer);
        } catch {
          fail('mqtt_malformed_packet');
          return;
        }
        this.rxBuffer = decoded.rest;

        for (const pkt of decoded.packets) {
          if (pkt.type === 'CONNACK') {
            if (!settled) {
              if (pkt.returnCode === 0) {
                settled = true;
                clearTimeout(timer);
                this.startPing(opts.keepAliveSec);
                resolve(url);
              } else {
                fail(`mqtt_connack_${pkt.returnCode}`);
              }
            }
          } else if (pkt.type === 'PUBLISH') {
            for (const h of this.messageHandlers) {
              try {
                h(pkt.topic, pkt.payload);
              } catch {}
            }
          }
        }
      };

      ws.onerror = () => {
        if (!settled) fail('mqtt_ws_error');
      };

      ws.onclose = () => {
        if (!settled) {
          fail('mqtt_ws_closed');
          return;
        }
        if (this.ws === ws) {
          this.stopPing();
          this.ws = null;
          this.connectedUrl = null;
          for (const h of this.closeHandlers) {
            try {
              h();
            } catch {}
          }
        }
      };
    });
  }

  private startPing(keepAliveSec: number): void {
    this.stopPing();
    const intervalMs = Math.max(5000, Math.floor((keepAliveSec * 1000) / 2));
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        try {
          this.ws.send(buildPingReqPacket());
        } catch {}
      }
    }, intervalMs);
  }

  private stopPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private nextId(): number {
    const id = this.nextPacketId;
    this.nextPacketId = this.nextPacketId >= 65535 ? 1 : this.nextPacketId + 1;
    return id;
  }

  public subscribe(topic: string): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(buildSubscribePacket(this.nextId(), topic));
    return true;
  }

  public unsubscribe(topic: string): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(buildUnsubscribePacket(this.nextId(), topic));
    return true;
  }

  public publish(topic: string, payload: string, opts?: { retain?: boolean }): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(buildPublishPacket(topic, payload, Boolean(opts?.retain)));
    return true;
  }

  public disconnect(): void {
    this.stopPing();
    const ws = this.ws;
    this.ws = null;
    this.connectedUrl = null;
    this.rxBuffer = new Uint8Array(0);
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(buildDisconnectPacket());
        }
      } catch {}
      try {
        ws.close();
      } catch {}
    }
  }
}
