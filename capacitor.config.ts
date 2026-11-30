import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.hdrezka.app',
  appName: 'HDREZKA',
  webDir: 'dist/renderer',
  backgroundColor: '#070507',
  android: {
    allowMixedContent: true,
    backgroundColor: '#070507',
  },
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
  plugins: {
    CapacitorHttp: {
      enabled: true,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#0B070A',
    },
  },
};

export default config;
