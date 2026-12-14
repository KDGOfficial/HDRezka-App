const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const esbuild = require('esbuild');

function loadTsModule(relPath) {
  const absPath = path.resolve(__dirname, '..', relPath);
  const built = esbuild.buildSync({
    entryPoints: [absPath],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['electron'],
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', built.outputFiles[0].text);
  fn(require, mod, mod.exports);
  return mod.exports;
}

const wt = loadTsModule('src/shared/watchTogether.ts');
const { WatchTogetherHub } = loadTsModule('src/shared/watchTogetherHub.ts');
const mqtt = loadTsModule('src/shared/mqttWsClient.ts');

test('parseWatchTogetherInvite handles hdrezka://, com.hdrezka.app://, https://, and plain codes', () => {
  const link = wt.buildWatchTogetherInviteLink('ab12cd', 'http://192.168.1.50:48721/');
  assert.equal(link, 'hdrezka://watch/AB12CD?server=http%3A%2F%2F192.168.1.50%3A48721');

  const parsed1 = wt.parseWatchTogetherInvite(link);
  assert.deepEqual(parsed1, { code: 'AB12CD', serverUrl: 'http://192.168.1.50:48721' });

  const parsed2 = wt.parseWatchTogetherInvite('com.hdrezka.app://watch/k7m9p2?server=https%3A%2F%2Fwt.example.com');
  assert.deepEqual(parsed2, { code: 'K7M9P2', serverUrl: 'https://wt.example.com' });

  const parsed3 = wt.parseWatchTogetherInvite('http://10.0.0.5:48721/watch/X9Y8Z7');
  assert.deepEqual(parsed3, { code: 'X9Y8Z7', serverUrl: 'http://10.0.0.5:48721' });

  const parsed4 = wt.parseWatchTogetherInvite('HZ-q1w2e3');
  assert.deepEqual(parsed4, { code: 'Q1W2E3' });

  assert.equal(wt.parseWatchTogetherInvite(''), null);
  assert.equal(wt.parseWatchTogetherInvite('ab'), null);
});

test('computeClockOffset and getExpectedPlaybackPosition accurately project server-authoritative timecode', () => {
  const { offsetMs, rttMs } = wt.computeClockOffset(1000, 1550, 1100);
  assert.equal(rttMs, 100);
  assert.equal(offsetMs, 500);

  const playing = {
    isPlaying: true,
    positionSec: 120,
    playbackRate: 1.5,
    updatedAtServerMs: 10_000,
    updatedBy: 'host',
    revision: 2,
  };
  assert.equal(wt.getExpectedPlaybackPosition(playing, 14_000), 126);

  const paused = { ...playing, isPlaying: false };
  assert.equal(wt.getExpectedPlaybackPosition(paused, 20_000), 120);
});

test('computeDriftCorrection distinguishes ignore, soft rate nudge, hard seek, pause/play, and local speed override', () => {
  const playback = {
    isPlaying: true,
    positionSec: 100,
    playbackRate: 1,
    updatedAtServerMs: 10_000,
    updatedBy: 'host',
    revision: 3,
  };

  // At serverNow=12_000, expected position is 102s
  const tiny = wt.computeDriftCorrection(101.8, true, playback, 12_000);
  assert.equal(tiny.action, 'none');

  const moderate = wt.computeDriftCorrection(101.2, true, playback, 12_000);
  assert.equal(moderate.action, 'rate');
  assert.ok(moderate.targetRate > 1);

  const large = wt.computeDriftCorrection(95, true, playback, 12_000);
  assert.equal(large.action, 'seek');
  assert.equal(large.targetPositionSec, 102);

  // Local speed override disables soft rate nudges while keeping hard seek
  const overridden = wt.computeDriftCorrection(101.2, true, playback, 12_000, { overrideSpeed: 1.25 });
  assert.equal(overridden.action, 'none');
  assert.equal(overridden.targetRate, 1.25);

  const shouldPause = wt.computeDriftCorrection(100, true, { ...playback, isPlaying: false }, 12_000);
  assert.equal(shouldPause.action, 'pause');
});

test('WatchTogetherHub enforces passwords, capacity, invite toggle, permissions, and seamless reconnect', () => {
  const hub = new WatchTogetherHub();
  const created = hub.createRoom(
    {
      name: 'Friday Cinema',
      isPublic: true,
      password: 'secret',
      maxParticipants: 2,
      allowInviteLink: false,
      controlMode: 'host-only',
      voiceEnabled: true,
      pauseOnBuffer: false,
      host: { id: 'host_1', name: 'Alice', platform: 'windows' },
    },
    1000
  );
  assert.equal(created.ok, true);
  const { snapshot: room, participantId: hostId, token: hostToken } = created.data;

  // Public room listing hides password but marks hasPassword=true
  const listed = hub.listPublicRooms(1100);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].hasPassword, true);

  // Invite link disabled blocks viaInvite join
  const blockedInvite = hub.joinRoom(
    {
      code: room.code,
      password: 'secret',
      viaInvite: true,
      participant: { id: 'usr_2', name: 'Bob', platform: 'android' },
    },
    1200
  );
  assert.equal(blockedInvite.ok, false);
  assert.equal(blockedInvite.error, 'invites_disabled');

  // Wrong password rejected
  const badPw = hub.joinRoom(
    {
      code: room.code,
      password: 'wrong',
      participant: { id: 'usr_2', name: 'Bob', platform: 'android' },
    },
    1300
  );
  assert.equal(badPw.ok, false);
  assert.equal(badPw.error, 'invalid_password');

  // Correct password succeeds
  const joined = hub.joinRoom(
    {
      code: room.code,
      password: 'secret',
      participant: { id: 'usr_2', name: 'Bob', platform: 'android' },
    },
    1400
  );
  assert.equal(joined.ok, true);
  const { participantId: bobId, token: bobToken } = joined.data;

  // Room full rejects 3rd participant
  const full = hub.joinRoom(
    {
      code: room.code,
      password: 'secret',
      participant: { id: 'usr_3', name: 'Charlie', platform: 'android' },
    },
    1500
  );
  assert.equal(full.ok, false);
  assert.equal(full.error, 'room_full');

  // Seamless reconnect with reconnectToken works even when room is at max capacity
  const reconnected = hub.joinRoom(
    {
      code: room.code,
      participant: { id: bobId, name: 'Bob (Reconnected)', platform: 'android' },
      reconnectToken: bobToken,
    },
    1600
  );
  assert.equal(reconnected.ok, true);
  assert.equal(reconnected.data.snapshot.participants.length, 2);

  // Host-only playback denies Bob, allows Alice
  const deniedPlay = hub.updatePlayback(room.id, bobId, bobToken, { isPlaying: true, positionSec: 15 }, 2000);
  assert.equal(deniedPlay.ok, false);
  assert.equal(deniedPlay.error, 'control_denied');

  const hostPlay = hub.updatePlayback(room.id, hostId, hostToken, { isPlaying: true, positionSec: 15 }, 2000);
  assert.equal(hostPlay.ok, true);
  assert.equal(hostPlay.data.playback.isPlaying, true);
  assert.equal(hostPlay.data.playback.positionSec, 15);
});

test('WatchTogetherHub buffering mode respects pauseOnBuffer setting (default false vs enabled true)', () => {
  const hub = new WatchTogetherHub();
  const created = hub.createRoom(
    {
      name: 'Buffer Test',
      pauseOnBuffer: false,
      host: { id: 'h1', name: 'Host', platform: 'windows' },
    },
    1000
  );
  const { snapshot: room, participantId: hId, token: hTok } = created.data;
  const joined = hub.joinRoom({ code: room.code, participant: { id: 'g1', name: 'Guest', platform: 'android' } }, 1100);
  const { participantId: gId, token: gTok } = joined.data;

  hub.updatePlayback(room.id, hId, hTok, { isPlaying: true, positionSec: 30 }, 2000);

  // Default pauseOnBuffer=false: Guest buffering must NOT pause others
  const buf1 = hub.reportBuffering(room.id, gId, gTok, true, 3000);
  assert.equal(buf1.ok, true);
  assert.equal(buf1.data.playback.isPlaying, true);

  // Clear buffering, enable pauseOnBuffer=true
  hub.reportBuffering(room.id, gId, gTok, false, 3500);
  hub.updateRoomSettings(room.id, hId, hTok, { pauseOnBuffer: true }, 4000);

  // Now Guest buffering pauses playback and auto-resumes when finished
  const buf2 = hub.reportBuffering(room.id, gId, gTok, true, 5000);
  assert.equal(buf2.data.playback.isPlaying, false);
  assert.equal(buf2.data.playback.pausedForBuffering, true);

  const buf3 = hub.reportBuffering(room.id, gId, gTok, false, 7000);
  assert.equal(buf3.data.playback.isPlaying, true);
  assert.equal(buf3.data.playback.pausedForBuffering, false);
});

test('WatchTogetherHub handles chat, reactions, delete permissions, queue voting, voice signaling, and host promotion', async () => {
  const hub = new WatchTogetherHub();
  const created = hub.createRoom(
    {
      name: 'Anime Night',
      voiceEnabled: true,
      host: { id: 'h1', name: 'Host', platform: 'windows' },
    },
    1000
  );
  const { snapshot: room, participantId: hId, token: hTok } = created.data;
  const joined = hub.joinRoom({ code: room.code, participant: { id: 'g1', name: 'Guest', platform: 'android' } }, 1200);
  const { participantId: gId, token: gTok } = joined.data;

  // Chat + reactions + delete
  const sent = hub.sendMessage(room.id, gId, gTok, 'Hello everyone!', 1300);
  const msg = sent.data.messages.find((m) => m.type === 'text');
  assert.ok(msg);
  const reacted = hub.toggleMessageReaction(room.id, hId, hTok, msg.id, '🔥', 1400);
  assert.deepEqual(reacted.data.messages.find((m) => m.id === msg.id).reactions['🔥'], [hId]);
  const deleted = hub.deleteMessage(room.id, gId, gTok, msg.id, 1500);
  assert.equal(deleted.data.messages.find((m) => m.id === msg.id).deleted, true);

  // Queue + voting sorts higher-voted item first
  const q1 = hub.addToQueue(
    room.id,
    hId,
    hTok,
    { mediaId: 'm1', title: 'Movie A', poster: '', type: 'films' },
    1600
  );
  const q2 = hub.addToQueue(
    room.id,
    gId,
    gTok,
    { mediaId: 'm2', title: 'Movie B', poster: '', type: 'films' },
    1800
  );
  const movieBId = q2.data.queue.find((x) => x.media.mediaId === 'm2').id;
  const voted = hub.toggleQueueVote(room.id, hId, hTok, movieBId, 1800);
  assert.equal(voted.data.queue[0].media.mediaId, 'm2');
  assert.equal(voted.data.queue[0].votes.length, 2);

  // Play top-voted item from queue
  const played = hub.playFromQueue(room.id, hId, hTok, undefined, 1901);
  assert.equal(played.data.media.mediaId, 'm2');
  assert.equal(played.data.queue.length, 1);

  // WebRTC voice signaling targeted delivery
  hub.setVoiceState(room.id, hId, hTok, { voiceJoined: true }, 2000);
  hub.setVoiceState(room.id, gId, gTok, { voiceJoined: true }, 2100);
  hub.sendVoiceSignal(room.id, hId, hTok, { toId: gId, kind: 'offer', payload: { sdp: 'v=0' } }, 2200);
  const polled = await hub.pollEvents(room.id, gId, gTok, played.data.eventSeq + 10, 0, 500, 2250);
  assert.equal(polled.ok, true);
  assert.equal(polled.data.signals.length, 1);
  assert.equal(polled.data.signals[0].kind, 'offer');

  // Host leaves -> Guest becomes host automatically
  hub.leaveRoom(room.id, hId, hTok, 2300);
  const afterLeave = hub.getRoomSnapshot(room.id, gId, gTok, 2400);
  assert.equal(afterLeave.ok, true);
  assert.equal(afterLeave.data.hostId, gId);
});

test('WatchTogetherHub HTTP router serves end-to-end room creation, join, playback sync, and clock time over real HTTP', async () => {
  const hub = new WatchTogetherHub();
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (hub.handleHttpRequest(req, res, reqUrl.pathname, reqUrl)) return;
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const timeRes = await fetch(`${base}/api/watch-together/time?clientSentAtMs=12345`).then((r) => r.json());
    assert.equal(timeRes.ok, true);
    assert.equal(timeRes.clientSentAtMs, 12345);
    assert.equal(typeof timeRes.serverNowMs, 'number');

    const createRes = await fetch(`${base}/api/watch-together/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'HTTP Room',
        host: { name: 'WinHost', platform: 'windows' },
      }),
    }).then((r) => r.json());
    assert.equal(createRes.ok, true);
    const { snapshot, participantId, token } = createRes.data;

    const pbRes = await fetch(`${base}/api/watch-together/rooms/${snapshot.id}/playback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-WT-Participant': participantId,
        'X-WT-Token': token,
      },
      body: JSON.stringify({ isPlaying: true, positionSec: 42.5, playbackRate: 1.25 }),
    }).then((r) => r.json());
    assert.equal(pbRes.ok, true);
    assert.equal(pbRes.data.playback.isPlaying, true);
    assert.equal(pbRes.data.playback.positionSec, 42.5);
    assert.equal(pbRes.data.playback.playbackRate, 1.25);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('WatchTogetherHub preserves queued signals on aborted polls, rejects kicked waiters, and blocks kicked rejoin', async () => {
  const hub = new WatchTogetherHub();
  const created = hub.createRoom(
    { name: 'Security Room', voiceEnabled: true, host: { id: 'h1', name: 'Host', platform: 'windows' } },
    1000
  );
  const { snapshot, participantId: hId, token: hTok } = created.data;
  const joined = hub.joinRoom(
    { code: snapshot.code, participant: { id: 'g1', name: 'Guest', platform: 'android' } },
    1100
  );
  const { participantId: gId, token: gTok } = joined.data;

  // Reject invalid voice signal kind and self-signaling
  const badKind = hub.sendVoiceSignal(snapshot.id, hId, hTok, { toId: gId, kind: 'bogus', payload: {} }, 1150);
  assert.equal(badKind.ok, false);
  assert.equal(badKind.error, 'invalid_signal_kind');
  const selfSig = hub.sendVoiceSignal(snapshot.id, hId, hTok, { toId: hId, kind: 'offer', payload: {} }, 1160);
  assert.equal(selfSig.ok, false);
  assert.equal(selfSig.error, 'invalid_target');

  // Queue a real WebRTC signal, then poll with an already-aborted AbortSignal -> signal must NOT be drained
  hub.sendVoiceSignal(snapshot.id, hId, hTok, { toId: gId, kind: 'offer', payload: { sdp: 'v=0' } }, 1200);
  const ac = new AbortController();
  ac.abort();
  await hub.pollEvents(snapshot.id, gId, gTok, 999, 0, 500, 1250, ac.signal);

  const nextPoll = await hub.pollEvents(snapshot.id, gId, gTok, 999, 0, 50, 1300);
  assert.equal(nextPoll.ok, true);
  assert.equal(nextPoll.data.signals.length, 1);
  assert.equal(nextPoll.data.signals[0].kind, 'offer');

  // Kicking a participant while they are actively long-polling immediately fails their poll with 403 kicked
  const curSnap = hub.getRoomSnapshot(snapshot.id, gId, gTok, 1350).data;
  const activePoll = hub.pollEvents(snapshot.id, gId, gTok, curSnap.eventSeq, 0, 2000, 1400);
  const kickRes = hub.kickParticipant(snapshot.id, hId, hTok, gId, 1450);
  assert.equal(kickRes.ok, true);

  const kickedPoll = await activePoll;
  assert.equal(kickedPoll.ok, false);
  assert.equal(kickedPoll.status, 403);
  assert.equal(kickedPoll.error, 'kicked');

  // Kicked participant cannot silently auto-rejoin the same room
  const rejoinRes = hub.joinRoom(
    { code: snapshot.code, participant: { id: gId, name: 'Guest', platform: 'android' }, reconnectToken: gTok },
    1500
  );
  assert.equal(rejoinRes.ok, false);
  assert.equal(rejoinRes.status, 403);
  assert.equal(rejoinRes.error, 'kicked');
});

test('WatchTogetherHub HTTP router handles live long-poll delivery and malformed URI roomId safely', async () => {
  const hub = new WatchTogetherHub();
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (hub.handleHttpRequest(req, res, reqUrl.pathname, reqUrl)) return;
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // Malformed percent-encoding must return 400 instead of throwing URIError
    const badUriResp = await fetch(`${base}/api/watch-together/rooms/%E0%A4%A/poll`);
    assert.equal(badUriResp.status, 400);
    const badUriJson = await badUriResp.json();
    assert.equal(badUriJson.error, 'invalid_room_id');

    const createRes = await fetch(`${base}/api/watch-together/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'LongPoll Room', host: { name: 'H', platform: 'windows' } }),
    }).then((r) => r.json());
    const { snapshot, participantId, token } = createRes.data;

    // Live HTTP long-poll wakes up when a chat message is posted
    const pollPromise = fetch(
      `${base}/api/watch-together/rooms/${snapshot.id}/poll?sinceSeq=${snapshot.eventSeq}&timeout=3000`,
      { headers: { 'X-WT-Participant': participantId, 'X-WT-Token': token } }
    ).then((r) => r.json());

    await new Promise((r) => setTimeout(r, 60));
    await fetch(`${base}/api/watch-together/rooms/${snapshot.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-WT-Participant': participantId, 'X-WT-Token': token },
      body: JSON.stringify({ text: 'Sync check' }),
    });

    const pollRes = await pollPromise;
    assert.equal(pollRes.ok, true);
    assert.ok(pollRes.data.snapshot.eventSeq > snapshot.eventSeq);
    assert.ok(pollRes.data.snapshot.messages.some((m) => m.text === 'Sync check'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Watch Together is wired across syncServer, Electron deep links, AndroidManifest, Sidebar, MobileNav, App, DetailsPage, and VideoPlayer', () => {
  const read = (rel) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');

  assert.match(read('src/main/syncServer.ts'), /WatchTogetherHub/);
  assert.match(read('src/main/syncServer.ts'), /X-WT-Participant/);
  assert.match(read('src/main/main.ts'), /setAsDefaultProtocolClient\('hdrezka'\)/);
  assert.match(read('android/app/src/main/AndroidManifest.xml'), /android:scheme="hdrezka"/);
  assert.match(read('android/app/src/main/AndroidManifest.xml'), /RECORD_AUDIO/);
  assert.match(read('src/renderer/components/Sidebar.tsx'), /watchTogether/);
  assert.match(
    read('src/renderer/components/Sidebar.tsx'),
    /id:\s*'erotica'[^}]*section:\s*'main'[\s\S]*?id:\s*'watchTogether'[^}]*section:\s*'main'[\s\S]*?id:\s*'collections'/
  );
  assert.match(read('src/renderer/components/MobileNav.tsx'), /watchTogether/);
  assert.match(read('src/renderer/App.tsx'), /WatchTogetherPage/);
  assert.match(read('src/renderer/components/VideoPlayer.tsx'), /WatchTogetherPlayerOverlay/);
  assert.match(read('src/renderer/pages/DetailsPage.tsx'), /watchTogetherCardBtn/);
  // Regression guards for voiceover reload isolation, ICE buffering, and stale snapshot monotonicity
  assert.match(read('src/renderer/components/WatchTogetherPlayerOverlay.tsx'), /isWatchingRoomMedia/);
  assert.match(read('src/renderer/components/WatchTogetherPlayerOverlay.tsx'), /readySinceRef/);
  assert.match(read('src/renderer/stores/useWatchTogetherStore.ts'), /pendingIceCandidates/);
  assert.match(read('src/renderer/stores/useWatchTogetherStore.ts'), /isStaleSnapshot/);
  assert.match(read('src/renderer/stores/useWatchTogetherStore.ts'), /res\.error !== 'kicked'/);
  assert.match(read('src/renderer/stores/useWatchTogetherStore.ts'), /hdrezka_wt_nickname/);
  assert.match(read('src/renderer/pages/WatchTogetherPage.tsx'), /modeCloud/);
  assert.match(read('src/renderer/pages/WatchTogetherPage.tsx'), /useState<WatchTogetherControlMode>\('everyone'\)/);
  assert.match(read('src/renderer/pages/WatchTogetherPage.tsx'), /setNickname/);
  assert.match(read('src/renderer/components/WatchTogetherPlayerOverlay.tsx'), /isWatchingRoomMedia,\s*isReady\]/);
  assert.match(read('src/renderer/components/WatchTogetherPlayerOverlay.tsx'), /loadedmetadata/);
});

test('normalizeWatchTogetherServerUrl cleans hdrezka-sync:// prefixes and preserves valid URLs', () => {
  assert.equal(
    wt.normalizeWatchTogetherServerUrl('http://hdrezka-sync://192.168.100.90:38472/465772'),
    'http://192.168.100.90:38472'
  );
  assert.equal(
    wt.normalizeWatchTogetherServerUrl('hdrezka-sync://192.168.0.105:38472/17320'),
    'http://192.168.0.105:38472'
  );
  assert.equal(
    wt.normalizeWatchTogetherServerUrl('https://wt.example.com/'),
    'https://wt.example.com'
  );
  assert.equal(
    wt.normalizeWatchTogetherServerUrl('wss://broker.emqx.io:8084/mqtt/'),
    'wss://broker.emqx.io:8084/mqtt'
  );
  assert.equal(wt.normalizeWatchTogetherServerUrl('192.168.1.10:38472'), 'http://192.168.1.10:38472');
});

test('mqttWsClient encodes and decodes MQTT 3.1.1 packets including fragmented/coalesced buffers', () => {
  assert.deepEqual(mqtt.encodeRemainingLength(0), [0]);
  assert.deepEqual(mqtt.encodeRemainingLength(127), [127]);
  assert.deepEqual(mqtt.encodeRemainingLength(128), [0x80, 0x01]);
  assert.deepEqual(mqtt.encodeRemainingLength(16384), [0x80, 0x80, 0x01]);

  const connPkt = mqtt.buildConnectPacket({
    clientId: 'test_client',
    keepAliveSec: 25,
    will: { topic: 'hdrezka/wt/v1/lobbies/TEST01', payload: '', retain: true },
  });
  assert.equal(connPkt[0], 0x10);

  const pub1 = mqtt.buildPublishPacket('hdrezka/wt/v1/lobbies/ABC123', '{"ok":true}', true);
  const pub2 = mqtt.buildPublishPacket('hdrezka/wt/v1/rooms/ABC123/state', '{"seq":2}', false);
  const connack = new Uint8Array([0x20, 0x02, 0x00, 0x00]);
  const combined = new Uint8Array(connack.length + pub1.length + pub2.length);
  combined.set(connack, 0);
  combined.set(pub1, connack.length);
  combined.set(pub2, connack.length + pub1.length);

  // Feed first half (splits pub1 mid-frame), then rest
  const split = connack.length + 5;
  const first = mqtt.decodeMqttPackets(combined.subarray(0, split));
  assert.equal(first.packets.length, 1);
  assert.equal(first.packets[0].type, 'CONNACK');
  assert.equal(first.packets[0].returnCode, 0);

  const tail = new Uint8Array(first.rest.length + (combined.length - split));
  tail.set(first.rest, 0);
  tail.set(combined.subarray(split), first.rest.length);
  const second = mqtt.decodeMqttPackets(tail);
  assert.equal(second.packets.length, 2);
  assert.equal(second.rest.length, 0);
  assert.equal(second.packets[0].topic, 'hdrezka/wt/v1/lobbies/ABC123');
  assert.equal(second.packets[0].payload, '{"ok":true}');
  assert.equal(second.packets[0].retain, true);
  assert.equal(second.packets[1].topic, 'hdrezka/wt/v1/rooms/ABC123/state');
  assert.equal(second.packets[1].payload, '{"seq":2}');
  assert.equal(second.packets[1].retain, false);
});

test('Isomorphic WatchTogetherHub dispatchRpc handles join, playback, chat, queue, voice signal, and kick', () => {
  const hub = new WatchTogetherHub();
  const createdRes = hub.createRoom({
    name: 'Cloud Room',
    isPublic: true,
    password: 'secret',
    controlMode: 'host-only',
    host: { id: 'host_1', name: 'Host', platform: 'windows' },
  });
  assert.equal(createdRes.ok, true);
  const created = createdRes.data;

  const badJoin = hub.dispatchRpc(created.snapshot.id, 'join', {
    code: created.snapshot.code,
    password: 'wrong',
    participant: { id: 'guest_1', name: 'Android', platform: 'android' },
  });
  assert.equal(badJoin.ok, false);
  assert.equal(badJoin.error, 'invalid_password');

  const goodJoin = hub.dispatchRpc(created.snapshot.id, 'join', {
    code: created.snapshot.code,
    password: 'secret',
    participant: { id: 'guest_1', name: 'Android', platform: 'android' },
  });
  assert.equal(goodJoin.ok, true);
  assert.equal(goodJoin.data.snapshot.participants.length, 2);

  const chatRes = hub.dispatchRpc(
    created.snapshot.id,
    'chat',
    { text: 'Hello from Android' },
    { participantId: goodJoin.data.participantId, token: goodJoin.data.token }
  );
  assert.equal(chatRes.ok, true);
  assert.ok(chatRes.data.messages.some((m) => m.text === 'Hello from Android'));

  const sigRes = hub.dispatchRpc(
    created.snapshot.id,
    'voice_signal',
    { toId: created.participantId, kind: 'offer', payload: { sdp: 'v=0' } },
    { participantId: goodJoin.data.participantId, token: goodJoin.data.token }
  );
  assert.equal(sigRes.ok, true);
  assert.equal(sigRes.data.toId, created.participantId);

  const kickRes = hub.dispatchRpc(
    created.snapshot.id,
    'kick',
    { targetId: goodJoin.data.participantId },
    { participantId: created.participantId, token: created.token }
  );
  assert.equal(kickRes.ok, true);
  assert.equal(kickRes.data.participants.length, 1);
});

test('WatchTogetherHub host mute enforces server-side mute across setVoiceState, dispatchRpc, and HTTP', async () => {
  const hub = new WatchTogetherHub();
  const t0 = Date.now();
  const created = hub.createRoom(
    { name: 'Moderation Room', voiceEnabled: true, host: { id: 'h1', name: 'Host', platform: 'windows' } },
    t0
  );
  const { snapshot, participantId: hId, token: hTok } = created.data;
  const joined = hub.joinRoom(
    { code: snapshot.code, participant: { id: 'g1', name: 'Guest', platform: 'android' } },
    t0 + 10
  );
  const { participantId: gId, token: gTok } = joined.data;

  // Guest joins voice unmuted
  const vJoin = hub.setVoiceState(snapshot.id, gId, gTok, { voiceJoined: true, voiceMuted: false }, t0 + 20);
  assert.equal(vJoin.ok, true);
  assert.equal(vJoin.data.participants.find((p) => p.id === gId).voiceMuted, false);

  // Guest cannot mute host
  const guestTryMute = hub.setParticipantMuted(snapshot.id, gId, gTok, hId, true, t0 + 30);
  assert.equal(guestTryMute.ok, false);
  assert.equal(guestTryMute.status, 403);
  assert.equal(guestTryMute.error, 'host_only');

  // Host cannot mute self or nonexistent user
  const selfMute = hub.setParticipantMuted(snapshot.id, hId, hTok, hId, true, t0 + 40);
  assert.equal(selfMute.ok, false);
  assert.equal(selfMute.error, 'cannot_mute_self');
  const missingMute = hub.setParticipantMuted(snapshot.id, hId, hTok, 'nobody', true, t0 + 50);
  assert.equal(missingMute.ok, false);
  assert.equal(missingMute.status, 404);

  // Host mutes guest via dispatchRpc (and duplicate mute is idempotent)
  const mutedRes = hub.dispatchRpc(
    snapshot.id,
    'mute_participant',
    { targetId: gId, muted: true },
    { participantId: hId, token: hTok },
    t0 + 60
  );
  assert.equal(mutedRes.ok, true);
  const mutedGuest = mutedRes.data.participants.find((p) => p.id === gId);
  assert.equal(mutedGuest.hostMuted, true);
  assert.equal(mutedGuest.voiceMuted, true);
  const muteMsgsBefore = mutedRes.data.messages.filter((m) => m.systemCode === 'muted').length;
  assert.equal(muteMsgsBefore, 1);
  const dupMuteRes = hub.setParticipantMuted(snapshot.id, hId, hTok, gId, true, t0 + 65);
  assert.equal(dupMuteRes.ok, true);
  assert.equal(dupMuteRes.data.messages.filter((m) => m.systemCode === 'muted').length, 1);

  // Host-muted guest cannot self-unmute via setVoiceState
  const bypassAttempt = hub.setVoiceState(snapshot.id, gId, gTok, { voiceJoined: true, voiceMuted: false }, t0 + 70);
  assert.equal(bypassAttempt.ok, true);
  const stillMuted = bypassAttempt.data.participants.find((p) => p.id === gId);
  assert.equal(stillMuted.hostMuted, true);
  assert.equal(stillMuted.voiceMuted, true);

  // HTTP endpoint unmutes guest
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (hub.handleHttpRequest(req, res, reqUrl.pathname, reqUrl)) return;
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const unmuteHttp = await fetch(`${base}/api/watch-together/rooms/${snapshot.id}/mute-participant`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-WT-Participant': hId,
        'X-WT-Token': hTok,
      },
      body: JSON.stringify({ targetId: gId, muted: false }),
    }).then((r) => r.json());
    assert.equal(unmuteHttp.ok, true);
    assert.equal(unmuteHttp.data.participants.find((p) => p.id === gId).hostMuted, false);
    assert.ok(unmuteHttp.data.messages.some((m) => m.systemCode === 'unmuted'));

    // After host unmutes, guest can unmute themselves normally
    const unmutedSelf = hub.setVoiceState(snapshot.id, gId, gTok, { voiceJoined: true, voiceMuted: false }, Date.now());
    assert.equal(unmutedSelf.data.participants.find((p) => p.id === gId).voiceMuted, false);

    // Promoting a host-muted guest to host via transferHost clears hostMuted so new host is not locked muted
    const reMute = hub.setParticipantMuted(snapshot.id, hId, hTok, gId, true, Date.now());
    assert.equal(reMute.data.participants.find((p) => p.id === gId).hostMuted, true);
    const promoted = hub.transferHost(snapshot.id, hId, hTok, gId, Date.now());
    assert.equal(promoted.ok, true);
    assert.equal(promoted.data.participants.find((p) => p.id === gId).isHost, true);
    assert.equal(promoted.data.participants.find((p) => p.id === gId).hostMuted, false);
    const newHostUnmute = hub.setVoiceState(snapshot.id, gId, gTok, { voiceJoined: true, voiceMuted: false }, Date.now());
    assert.equal(newHostUnmute.data.participants.find((p) => p.id === gId).voiceMuted, false);

    // Same when current host leaves and a host-muted participant is auto-promoted
    const muteOldHost = hub.setParticipantMuted(snapshot.id, gId, gTok, hId, true, Date.now());
    assert.equal(muteOldHost.data.participants.find((p) => p.id === hId).hostMuted, true);
    const leftRes = hub.leaveRoom(snapshot.id, gId, gTok, Date.now());
    assert.equal(leftRes.ok, true);
    const snapAfterLeave = hub.getRoomSnapshot(snapshot.id, hId, hTok, Date.now());
    assert.equal(snapAfterLeave.data.participants.find((p) => p.id === hId).isHost, true);
    assert.equal(snapAfterLeave.data.participants.find((p) => p.id === hId).hostMuted, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Voice audio helpers compute RMS level, auto-ducked volume, and PTT key labels accurately', () => {
  // Silence (all 128) -> 0
  assert.equal(wt.computeAudioRmsLevel(new Uint8Array([128, 128, 128, 128])), 0);
  assert.equal(wt.computeAudioRmsLevel([]), 0);
  // Full-scale square wave (0 and 255) -> ~1
  const loud = wt.computeAudioRmsLevel(new Uint8Array([0, 255, 0, 255]));
  assert.ok(loud > 0.99 && loud <= 1);
  // Moderate signal (~0.25)
  const mid = wt.computeAudioRmsLevel(new Uint8Array([160, 96, 160, 96]));
  assert.ok(Math.abs(mid - 0.25) < 0.01);

  // Auto-ducking volume calculation & clamping
  assert.equal(wt.computeDuckedVolume(0.8, false), 0.8);
  assert.equal(wt.computeDuckedVolume(0.8, true, 0.35), 0.28);
  assert.equal(wt.computeDuckedVolume(0, true, 0.35), 0);
  assert.equal(wt.computeDuckedVolume(1.5, false), 1);
  assert.equal(wt.computeDuckedVolume(-0.2, true), 0);

  // PTT key labels
  assert.equal(wt.formatPttKeyLabel('KeyV'), 'V');
  assert.equal(wt.formatPttKeyLabel('Digit4'), '4');
  assert.equal(wt.formatPttKeyLabel('Space'), 'Space');
  assert.equal(wt.formatPttKeyLabel(''), 'V');
});

test('UI and store wire host mute, Push-to-Talk, per-user volume, in-player chat, and auto-ducking', () => {
  const read = (rel) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');
  const storeSrc = read('src/renderer/stores/useWatchTogetherStore.ts');
  const panelsSrc = read('src/renderer/components/WatchTogetherRoomPanels.tsx');
  const overlaySrc = read('src/renderer/components/WatchTogetherPlayerOverlay.tsx');

  assert.match(storeSrc, /muteParticipant:/);
  assert.match(storeSrc, /voiceInputMode/);
  assert.match(storeSrc, /setPttActive/);
  assert.match(storeSrc, /speakingPeerIds/);
  assert.match(storeSrc, /autoDuckingEnabled/);
  assert.match(storeSrc, /createAnalyser/);
  assert.match(storeSrc, /e\.ctrlKey \|\| e\.altKey \|\| e\.metaKey/);
  assert.match(storeSrc, /e\.stopImmediatePropagation\(\)/);

  assert.match(panelsSrc, /muteParticipant\(p\.id/);
  assert.match(panelsSrc, /voiceModeAlways/);
  assert.match(panelsSrc, /voiceModePtt/);
  assert.match(panelsSrc, /pttHoldBtn/);
  assert.match(panelsSrc, /autoDuckingLabel/);
  assert.match(panelsSrc, /setPointerCapture/);
  assert.match(panelsSrc, /e\.key\.startsWith\('Arrow'\) && e\.stopPropagation\(\)/);

  assert.match(overlaySrc, /computeDuckedVolume/);
  assert.match(overlaySrc, /floatingMessages/);
  assert.match(overlaySrc, /openChatDrawer/);
  assert.match(overlaySrc, /errorKicked/);
  assert.match(overlaySrc, /seenRoomIdRef/);
  assert.match(overlaySrc, /volumechange/);
  assert.match(overlaySrc, /setPointerCapture/);
});
