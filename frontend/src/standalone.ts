import {
  type Connection,
  createConnection,
  ERR_INVALID_AUTH,
  getAuth,
} from "home-assistant-js-websocket";
import type { Storage } from "./storage";

const hassUrl = location.origin;

/** Connect with the login that this phone remembers. */
export async function connectStandalone(storage: Storage): Promise<Connection> {
  const saveTokens = (tokens: Parameters<Storage["saveTokens"]>[0]) => {
    storage.saveTokens(tokens).catch((err) => console.error("Kookhulp: login not saved", err));
  };

  const returnsFromLogin = new URLSearchParams(location.search).has("auth_callback");
  if (!returnsFromLogin && !(await storage.loadTokens())) {
    throw ERR_INVALID_AUTH;
  }
  const authPromise = getAuth({
    hassUrl,
    limitHassInstance: true,
    saveTokens,
    loadTokens: () => storage.loadTokens(),
  });
  // The login code works only once, so do not leave it in the address.
  history.replaceState(history.state, "", location.pathname);

  let auth;
  try {
    auth = await authPromise;
  } catch (err) {
    if (!returnsFromLogin) {
      throw err;
    }
    console.error("Kookhulp: login failed", err);
    throw ERR_INVALID_AUTH;
  }

  try {
    return await createConnection({ auth });
  } catch (err) {
    if (err === ERR_INVALID_AUTH) {
      saveTokens(null);
    }
    throw err;
  }
}

/** Go to the login page of Home Assistant, which leads back to the app. */
export function login(): void {
  void getAuth({
    hassUrl,
    redirectUrl: `${hassUrl}/kookhulp-app/`,
    loadTokens: async () => null,
  });
}
