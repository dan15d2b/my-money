import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.whatmoney.app',
  appName: 'My Money',
  webDir: 'dist',
  backgroundColor: '#0D100E',
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#0D100E',
  },
  plugins: {
    FirebaseAuthentication: {
      skipNativeAuth: false,
      providers: ['google.com'],
    },
    CapacitorSQLite: {
      androidIsEncryption: true,
      androidBiometric: {
        biometricAuth: false,
        biometricTitle: 'My Money',
        biometricSubTitle: 'Acesso seguro ao cofre financeiro',
      },
    },
  },
};

export default config;
