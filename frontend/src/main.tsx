import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { connectStandalone, login } from "./standalone";
import { Storage } from "./storage";
import styles from "./styles.css?inline";
import { Sync } from "./sync";

const storage = new Storage();
const sync = new Sync(storage, () => connectStandalone(storage), { ownsConnection: true });
void sync.start();

// Ask Android not to clean up the list when the phone is running out of space.
void navigator.storage?.persist?.();

// Service workers only exist on https://. That is what makes the app open
// without a connection, so it has to be installed from the https:// address.
navigator.serviceWorker
  ?.register("/kookhulp-app/sw.js", { scope: "/kookhulp-app/" })
  .catch((err) => console.error("Kookhulp: opening offline is not available", err));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <style>{styles}</style>
    <App sync={sync} onLogin={login} />
  </StrictMode>,
);
