import * as SecureStore from "expo-secure-store";

/** The session token lives in the Keychain (iOS) / Keystore (Android), never in plain storage. */
const TOKEN_KEY = "sat.sessionToken";
const SHOP_KEY = "sat.shop";

export interface StoredShop {
  domain: string;
  name: string;
}

export async function getToken(): Promise<string | null> {
  return SecureStore.getItemAsync(TOKEN_KEY);
}

export async function saveSession(token: string, shop: StoredShop) {
  await SecureStore.setItemAsync(TOKEN_KEY, token);
  await SecureStore.setItemAsync(SHOP_KEY, JSON.stringify(shop));
}

export async function getShop(): Promise<StoredShop | null> {
  const raw = await SecureStore.getItemAsync(SHOP_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredShop;
  } catch {
    return null;
  }
}

export async function clearSession() {
  await SecureStore.deleteItemAsync(TOKEN_KEY);
  await SecureStore.deleteItemAsync(SHOP_KEY);
}
