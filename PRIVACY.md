# Privacy Policy — HDREZKA

HDREZKA is an open-source unofficial desktop and Android media client (`https://github.com/KDGOfficial/HDRezka-App`).

## Google Drive Data Access & Cloud Reserve
When you optionally connect your personal Google Drive account:
- HDREZKA requests only the minimal `https://www.googleapis.com/auth/drive.file` and `https://www.googleapis.com/auth/userinfo.email` scopes.
- The app creates a dedicated `HDREZKA` folder in your personal Google Drive and stores your library sync & backup file (`hdrezka-sync.json`: watch history, playback resume timestamps, favorites, wishlist, collections, interests, and linked device names) exclusively in your own Google Drive — allowing automatic sync across devices and automatic restoration on a new device.
- HDREZKA does **not** access, read, or modify any other files on your Google Drive.
- HDREZKA operates without any developer-hosted backend servers: your library data and OAuth tokens are stored locally on your devices and transferred directly between your device and Google APIs (`accounts.google.com`, `oauth2.googleapis.com`, `www.googleapis.com`).

## Android Local Backup File & Auto Backup
- On Android, HDREZKA automatically keeps a local library backup file (`Documents/HDREZKA/hdrezka-backup.json`) on your device and an app-private copy (`hdrezka-backup.json`, eligible for Android Auto Backup) so your watch history, favorites, collections, profiles, and settings survive APK uninstallation and reinstallation.
- **No OAuth tokens, refresh tokens, or API secrets are ever written to the public `Documents/HDREZKA/hdrezka-backup.json` file** — tokens remain strictly in app-private storage.

## Disconnecting & Data Deletion
- You can disconnect Google Drive at any time in **Settings → Personal Google Drive → Disconnect** (which removes stored tokens from the device) and delete the `HDREZKA` folder directly from your Google Drive.
- To delete the local Android backup file, remove `Documents/HDREZKA/hdrezka-backup.json` using your device's Files app.
