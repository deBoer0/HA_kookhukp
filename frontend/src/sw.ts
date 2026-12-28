/// <reference lib="webworker" />
import { clientsClaim, setCacheNameDetails } from "workbox-core";
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
  type PrecacheEntry,
} from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: (string | PrecacheEntry)[];
};

// Home Assistant has a service worker too, for the whole address. When that is
// activated, which happens at login and after updates, it deletes all caches with
// "-precache-" and its own address in the name. The default name has both, and
// then the app does not open without a connection.
setCacheNameDetails({ prefix: "kookhulp", suffix: "app" });

void self.skipWaiting();
clientsClaim();
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL("/kookhulp-app/index.html")));
