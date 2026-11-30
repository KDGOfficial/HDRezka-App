# Privacy Policy — HDREZKA

HDREZKA is an open-source unofficial desktop and Android media client (`https://github.com/KDGOfficial/HDRezka-App`).

## Google Drive Data Access
When you optionally connect your personal Google Drive account:
- HDREZKA requests only the minimal `https://www.googleapis.com/auth/drive.file` and `https://www.googleapis.com/auth/userinfo.email` scopes.
- The app creates a dedicated `HDREZKA` folder in your personal Google Drive and stores your library sync file (`hdrezka-sync.json`: watch history, playback resume timestamps, favorites, collections, and linked device names) exclusively in your own Google Drive.
- HDREZKA does **not** access, read, or modify any other files on your Google Drive.
- HDREZKA operates without any developer-hosted backend servers: your library data and OAuth tokens are stored locally on your devices and transferred directly between your device and Google APIs (`accounts.google.com`, `oauth2.googleapis.com`, `www.googleapis.com`).

## Disconnecting & Data Deletion
You can disconnect Google Drive at any time in **Settings → Personal Google Drive → Disconnect** (which removes stored tokens from the device) and delete the `HDREZKA` folder directly from your Google Drive.
