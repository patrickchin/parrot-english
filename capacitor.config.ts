import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.parrotbook.app',
  appName: 'Parrotbook',
  webDir: 'mobile-dist',
  loggingBehavior: 'none',
  ios: { backgroundColor: '#dcefff' },
  android: { backgroundColor: '#dcefff' },
};

export default config;
