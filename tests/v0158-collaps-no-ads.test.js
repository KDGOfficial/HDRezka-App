const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');

const rootDir = path.resolve(__dirname, '..');

function loadTs(relPath) {
  const fullPath = path.join(rootDir, relPath);
  const res = esbuild.buildSync({
    entryPoints: [fullPath],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['electron', '@capacitor/core', '@capacitor/app', '@capacitor/browser', '@capacitor/status-bar'],
  });
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (id === 'electron') {
      return {
        app: {
          name: 'hdrezka-desktop',
          getPath: () => os.tmpdir(),
          getName: () => 'HDREZKA',
          getVersion: () => '0.16.0',
          whenReady: () => new Promise(() => {}),
          commandLine: { appendSwitch: () => {} },
          isPackaged: false,
        },
        ipcMain: { handle: () => {}, on: () => {} },
        BrowserWindow: class {},
        shell: { openExternal: async () => true },
        session: { defaultSession: {} },
        screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
        net: { fetch: (...args) => global.fetch(...args) },
        webContents: { getAllWebContents: () => [] },
        webFrameMain: {},
      };
    }
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', res.outputFiles[0].text);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

const {
  APP_VERSION,
  isAdUrl,
  isCollapsCdnUrl,
  encodeCollapsCdnUrl,
  restoreCollapsLogicalUrl,
} = loadTs('src/shared/constants/index.ts');
const { parseCollapsEmbedHtml } = loadTs('src/core/providers/rezka/provider.ts');
const {
  wrapStreamUrlForAndroidProxy,
  createCollapsSafeHlsLoader,
} = loadTs('src/mobile/streamProxy.ts');

test('v0.16.0 encodeCollapsCdnUrl matches Collaps cdn.js cipher, is idempotent, and handles clock skew', () => {
  assert.equal(APP_VERSION, '0.16.0');

  const rawUrl = 'https://hye1eaipby4w.interkh.com/06_04_26/06/04/10/OB4BQYUA/EPYI4XC3.mp4/master.m3u8?t=1797448095&4deb7c15';
  assert.equal(isCollapsCdnUrl(rawUrl), true);
  assert.equal(isCollapsCdnUrl('https://cdn.example.com/master.m3u8'), false);

  const nowMs = 1796584095 * 1000;
  const hourBucket = Math.round(nowMs / 3_600_000);
  const L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const E = 'DlChEXitLONYRkFjAsnBbymWzSHMqKPgQZpvwerofJTVdIuUcxaG';
  const parsed = new URL(rawUrl);
  const expectedB64 = Buffer.from(`${hourBucket}/${parsed.pathname}${parsed.search}`, 'latin1').toString('base64');
  const expectedSubst = expectedB64.split('').map((c) => {
    const idx = L.indexOf(c);
    return idx >= 0 ? E[idx] : c;
  }).join('');
  const expectedUrl = `${parsed.origin}/x-en-x/${expectedSubst}`;

  const encoded = encodeCollapsCdnUrl(rawUrl, nowMs);
  assert.equal(encoded, expectedUrl);

  // Idempotent if already /x-en-x/
  assert.equal(encodeCollapsCdnUrl(encoded, nowMs), encoded);

  // Ignores non-media paths (e.g. .vtt subtitles or .webp thumbnails)
  const vttUrl = 'https://hye1eaipby4w.interkh.com/06_26_26/sub.vtt?t=1797448095';
  assert.equal(encodeCollapsCdnUrl(vttUrl, nowMs), vttUrl);

  // Clock-skew compensation: when `nowMs` is omitted, uses `t - 864000` if local clock differs > 1h
  const farFutureUrl = 'https://hye1eaipby4w.interkh.com/test/master.m3u8?t=2000864000';
  const skewed = encodeCollapsCdnUrl(farFutureUrl);
  assert.equal(skewed, encodeCollapsCdnUrl(farFutureUrl, (2000864000 - 864000) * 1000));
});

test('v0.16.0 restoreCollapsLogicalUrl restores un-encoded path while keeping redirected host', () => {
  const orig = 'https://hye1eaipby4w.interkh.com/06_04_26/master.m3u8?t=1797448095&4deb7c15';
  const redirectedEncoded = 'https://fazhzcezbdi.interkh.com/x-en-x/khw5Rhbx';
  assert.equal(
    restoreCollapsLogicalUrl(orig, redirectedEncoded),
    'https://fazhzcezbdi.interkh.com/06_04_26/master.m3u8?t=1797448095&4deb7c15'
  );
  assert.equal(
    restoreCollapsLogicalUrl(orig, 'https://x-bc.interkh.com/06_04_26/master.m3u8'),
    'https://x-bc.interkh.com/06_04_26/master.m3u8'
  );
});

test('v0.16.0 parseCollapsEmbedHtml extracts real var token and ignores lol decoy for series & movies', () => {
  const seriesHtml = `
    <script>
      var lol = ', f337de18cc64="f5c2d846"';
      var lok = 1, f337de18cc64= "4deb7c15";
      function add(o,k,u,q){if(o[k]){
        if(k[1]=='o'){u=new URL(o[k]);q=u.searchParams;q.set('m',q.get('m')+'&'+f337de18cc64);o[k]=u.href}
        else o[k]+='&'+f337de18cc64;
      }}
    </script>
    <script>
      seasons:[{"season":1,"episodes":[{"episode":1,"hls":"https://hye1eaipby4w.interkh.com/01/master.m3u8?t=1797448095","audio":{"names":["Укр. Проф. багатоголосий","Eng.Original"]},"cc":[]}]}], audio: {}
    </script>
  `;
  const parsedSeries = parseCollapsEmbedHtml(seriesHtml);
  assert.ok(parsedSeries, 'Series HTML should parse');
  const ep = parsedSeries.getEpisodeData(1, 1, 'Укр. Проф. багатоголосий');
  assert.ok(ep);
  assert.equal(
    ep.hls,
    'https://hye1eaipby4w.interkh.com/01/master.m3u8?t=1797448095&4deb7c15'
  );
  assert.ok(!ep.hls.includes('f5c2d846'), 'Must ignore decoy token in lol string');

  const movieHtml = `
    <script>
      var lol = ', c89e8613d85005="a7e72348"';
      var lok = 1, c89e8613d85005= "4deb7c15";
      function add(o,k,u,q){if(o[k]){ else o[k]+='&'+c89e8613d85005; }}
    </script>
    <script>
      source: { hls: "https:\\/\\/hye1eaipby4w.interkh.com\\/02\\/master.m3u8?t=1797448095", audio: {"names":["Дубляж"]}, cc: [] }
    </script>
  `;
  const parsedMovie = parseCollapsEmbedHtml(movieHtml);
  assert.ok(parsedMovie, 'Movie HTML should parse');
  const mv = parsedMovie.getEpisodeData();
  assert.ok(mv);
  assert.equal(
    mv.hls,
    'https://hye1eaipby4w.interkh.com/02/master.m3u8?t=1797448095&4deb7c15'
  );
  assert.ok(!mv.hls.includes('a7e72348'), 'Must ignore decoy token for movie');
});

test('v0.16.0 isAdUrl blocks Lift/Collaps ad domains and wrapStreamUrlForAndroidProxy marks collaps=1', () => {
  assert.equal(isAdUrl('https://distribrey.com/load-xml/?id=41452'), true);
  assert.equal(isAdUrl('https://cvt-s2.agl007.site/v/123.xml'), true);
  assert.equal(isAdUrl('https://liftapp.ink/'), true);
  assert.equal(isAdUrl('https://lift3.ws/start.json'), true);

  const wrapped = wrapStreamUrlForAndroidProxy(
    'https://hye1eaipby4w.interkh.com/01/master.m3u8?t=1',
    'http://127.0.0.1:41234',
    'https://rezka.ac',
    true
  );
  assert.match(wrapped, /&collaps=1$/);
});

test('v0.16.0 createCollapsSafeHlsLoader encodes Collaps URLs, restores responseURL, and falls back on HTTP 4xx/5xx', () => {
  const seenUrls = [];
  let failNext = true;

  class MockBaseLoader {
    constructor() {
      this.stats = { loaded: 0 };
      this.context = null;
    }
    destroy() {}
    abort() {}
    load(ctx, _cfg, cbs) {
      seenUrls.push(ctx.url);
      if (ctx.url.includes('/x-en-x/') && failNext) {
        failNext = false;
        cbs.onError({ code: 403, text: 'Forbidden' }, ctx, null, this.stats);
        return;
      }
      cbs.onSuccess(
        {
          url: ctx.url.includes('/x-en-x/')
            ? 'https://fazhzcezbdi.interkh.com/x-en-x/mocked'
            : ctx.url,
          data: '#EXTM3U',
        },
        this.stats,
        ctx,
        null
      );
    }
  }

  const LoaderCls = createCollapsSafeHlsLoader(MockBaseLoader, true);
  const loader = new LoaderCls({});
  const origUrl = 'https://hye1eaipby4w.interkh.com/01/master.m3u8?t=1797448095&4deb7c15';

  // 1st attempt: encoded URL returns 403 -> falls back to plain origUrl
  let firstSuccessUrl = '';
  loader.load(
    { url: origUrl },
    {},
    {
      onSuccess: (res, _stats, ctx) => {
        firstSuccessUrl = res.url;
        assert.equal(ctx.url, origUrl);
      },
      onError: () => assert.fail('Should recover via plain fallback'),
      onTimeout: () => assert.fail('Unexpected timeout'),
    }
  );
  assert.equal(seenUrls.length, 2);
  assert.ok(seenUrls[0].includes('/x-en-x/'));
  assert.equal(seenUrls[1], origUrl);
  assert.equal(firstSuccessUrl, origUrl);

  // 2nd attempt: encoded URL succeeds -> restores logical path with redirected host
  let secondSuccessUrl = '';
  loader.load(
    { url: origUrl },
    {},
    {
      onSuccess: (res) => {
        secondSuccessUrl = res.url;
      },
      onError: () => assert.fail('Should succeed'),
      onTimeout: () => assert.fail('Unexpected timeout'),
    }
  );
  assert.equal(
    secondSuccessUrl,
    'https://fazhzcezbdi.interkh.com/01/master.m3u8?t=1797448095&4deb7c15'
  );
});

test('v0.16.0 Desktop VideoPlayer and Android StreamProxyServer wire Collaps anti-ad protection', () => {
  const playerSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/VideoPlayer.tsx'), 'utf8');
  const proxyJava = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/StreamProxyServer.java'),
    'utf8'
  );
  const windowSrc = fs.readFileSync(path.join(rootDir, 'src/main/window.ts'), 'utf8');

  assert.match(playerSrc, /createCollapsSafeHlsLoader/);
  assert.match(playerSrc, /isCollapsStream/);
  assert.match(proxyJava, /COLLAPS_CIPHER_ALPHA/);
  assert.match(proxyJava, /encodeCollapsCdnUrl/);
  assert.match(proxyJava, /restoreCollapsLogicalUrl/);
  assert.match(proxyJava, /plainFallback/);
  assert.match(proxyJava, /delivembed\.cc/);
  assert.match(windowSrc, /delivembed\.cc/);
});
