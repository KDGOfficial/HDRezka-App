const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..');

function readBmpHeader(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.toString('ascii', 0, 2), 'BM', `${filePath} must be a valid BMP file`);
  const width = buf.readInt32LE(18);
  const height = Math.abs(buf.readInt32LE(22));
  const bpp = buf.readUInt16LE(28);
  const compression = buf.readUInt32LE(30);
  return { width, height, bpp, compression };
}

test('v0.15.0 version sync across package.json, constants, provider, gradle, and README', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const constantsSrc = fs.readFileSync(path.join(rootDir, 'src/shared/constants/index.ts'), 'utf8');
  const providerSrc = fs.readFileSync(path.join(rootDir, 'src/core/providers/rezka/provider.ts'), 'utf8');
  const gradleSrc = fs.readFileSync(path.join(rootDir, 'android/app/build.gradle'), 'utf8');
  const readmeSrc = fs.readFileSync(path.join(rootDir, 'README.md'), 'utf8');

  assert.equal(pkg.version, '0.15.0');
  assert.match(constantsSrc, /export const APP_VERSION = '0\.15\.0';/);
  assert.match(providerSrc, /public version = '0\.15\.0';/);
  assert.match(gradleSrc, /versionCode\s+1500/);
  assert.match(gradleSrc, /versionName\s+"0\.15\.0"/);
  assert.match(readmeSrc, /HDREZKA-Setup-0\.15\.0\.exe/);
  assert.match(readmeSrc, /HDREZKA-Portable-0\.15\.0\.exe/);
  assert.match(readmeSrc, /HDREZKA-Android-0\.15\.0\.apk/);
  assert.match(readmeSrc, /HDREZKA-NoSAC-0\.15\.0\.zip/);
});

test('v0.15.0 package.json NSIS config and 2x Neon Ember Cinema BMP assets are valid', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const nsis = pkg.build.nsis;

  assert.equal(nsis.oneClick, false);
  assert.equal(nsis.allowToChangeInstallationDirectory, false);
  assert.equal(nsis.installerIcon, 'resources/icon.ico');
  assert.equal(nsis.uninstallerIcon, 'resources/icon.ico');
  assert.equal(nsis.installerSidebar, 'build/installerSidebar.bmp');
  assert.equal(nsis.uninstallerSidebar, 'build/uninstallerSidebar.bmp');
  assert.equal(nsis.installerHeader, 'build/installerHeader.bmp');
  assert.equal(nsis.include, 'build/installer.nsh');
  assert.deepEqual(nsis.installerLanguages, ['en_US', 'ru_RU', 'uk_UA']);
  assert.equal(nsis.multiLanguageInstaller, true);

  const sidebar = readBmpHeader(path.join(rootDir, 'build/installerSidebar.bmp'));
  assert.deepEqual(sidebar, { width: 530, height: 850, bpp: 24, compression: 0 });

  const unSidebar = readBmpHeader(path.join(rootDir, 'build/uninstallerSidebar.bmp'));
  assert.deepEqual(unSidebar, { width: 530, height: 850, bpp: 24, compression: 0 });

  const header = readBmpHeader(path.join(rootDir, 'build/installerHeader.bmp'));
  assert.deepEqual(header, { width: 440, height: 164, bpp: 24, compression: 0 });
});

test('v0.15.0 build/installer.nsh defines dark chrome, custom pages, silent update guards, and RU/UK/EN strings', () => {
  const nsh = fs.readFileSync(path.join(rootDir, 'build/installer.nsh'), 'utf8');

  // Dark obsidian MUI2 theme + Win10/11 DWM dark titlebar & caption attributes
  assert.match(nsh, /!define MUI_BGCOLOR "0B070A"/);
  assert.match(nsh, /!define MUI_TEXTCOLOR "F5F0F3"/);
  assert.match(nsh, /DwmSetWindowAttribute\(p \$HWNDPARENT, i 20, \*i 1, i 4\)/);
  assert.match(nsh, /DwmSetWindowAttribute\(p \$HWNDPARENT, i 35, \*i 0x000A070B, i 4\)/);
  assert.match(nsh, /DarkMode_Explorer/);
  assert.match(nsh, /HDREZKA_SCALE \$1 760/);
  assert.match(nsh, /HDREZKA_SCALE \$2 520/);
  assert.match(nsh, /HDREZKA_WELCOME_NEXT/);

  // Custom hooks and silent/update preservation
  assert.match(nsh, /!macro customWelcomePage/);
  assert.match(nsh, /!macro customPageAfterChangeDir/);
  assert.match(nsh, /!macro customInstall/);
  assert.match(nsh, /!macro customFinishPage/);
  assert.match(nsh, /Function StartApp/);
  assert.match(nsh, /--updated/);
  assert.match(nsh, /\$\{IfNot\} \$\{Silent\}/);
  assert.match(nsh, /\$\{AndIfNot\} \$\{isUpdated\}/);

  // Uninstaller hooks
  assert.match(nsh, /!macro customUnWelcomePage/);
  assert.match(nsh, /!macro customUninstallPage/);

  // All three languages
  assert.match(nsh, /\$\{LANG_ENGLISH\}/);
  assert.match(nsh, /\$\{LANG_RUSSIAN\}/);
  assert.match(nsh, /\$\{LANG_UKRAINIAN\}/);
});
