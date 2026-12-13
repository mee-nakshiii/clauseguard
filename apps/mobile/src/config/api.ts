import Constants from 'expo-constants';
import { Platform } from 'react-native';

/**
 * Resolves the BFF base URL across Expo Web, Android Emulator, and physical LAN devices.
 * Priority:
 * 1. Explicit runtime override saved in secure/local storage (useful for LAN device testing)
 * 2. EXPO_PUBLIC_API_BASE_URL environment variable
 * 3. Platform-aware development fallback
 */
export function getDefaultApiBaseUrl(): string {
  const envUrl = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();
  if (envUrl) {
    return envUrl.replace(/\/+$/, '');
  }

  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.hostname) {
    return `http://${window.location.hostname}:4000`;
  }

  // In Expo Go / Dev Client on a physical device, hostUri contains `<laptop-lan-ip>:8081`
  const hostUri =
    Constants.expoConfig?.hostUri ??
    (Constants as unknown as { manifest2?: { extra?: { expoGo?: { debuggerHost?: string } } } })
      .manifest2?.extra?.expoGo?.debuggerHost;

  if (hostUri) {
    const host = hostUri.split(':')[0]?.trim();
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      return `http://${host}:4000`;
    }
  }

  if (Platform.OS === 'android') {
    // Android emulator routes host machine loopback through 10.0.2.2
    return 'http://10.0.2.2:4000';
  }

  return 'http://localhost:4000';
}
