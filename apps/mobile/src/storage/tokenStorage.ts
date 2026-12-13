import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const TOKEN_KEY = 'clauseguard_mobile_jwt';
const ORG_KEY = 'clauseguard_mobile_org_id';
const API_URL_KEY = 'clauseguard_mobile_api_base_url';

async function getItem(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  }
  return SecureStore.getItemAsync(key);
}

async function setItem(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

async function removeItem(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
    }
    return;
  }
  await SecureStore.deleteItemAsync(key);
}

export const mobileStorage = {
  getToken: () => getItem(TOKEN_KEY),
  setToken: (token: string) => setItem(TOKEN_KEY, token),
  clearToken: () => removeItem(TOKEN_KEY),

  getOrgId: () => getItem(ORG_KEY),
  setOrgId: (orgId: string) => setItem(ORG_KEY, orgId),
  clearOrgId: () => removeItem(ORG_KEY),

  getApiBaseUrlOverride: () => getItem(API_URL_KEY),
  setApiBaseUrlOverride: (url: string) => setItem(API_URL_KEY, url),
  clearApiBaseUrlOverride: () => removeItem(API_URL_KEY),
};
