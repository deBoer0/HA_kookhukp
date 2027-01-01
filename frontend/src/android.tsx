import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { connectionOf, LocalConnection, phoneOf } from "./local";
import { Storage } from "./storage";
import styles from "./styles.css?inline";
import { Sync } from "./sync";

const android = window.kookhulpAndroid;
const local = new LocalConnection(android);
const phone = phoneOf(android, local);
const sync = new Sync(new Storage(), async () => connectionOf(local), {
  ownsConnection: false,
  local: true,
  // The first time, an old phone needs a while to unpack everything.
  timeout: 60_000,
});
void sync.start();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <style>{styles}</style>
    <App sync={sync} phone={phone} />
  </StrictMode>,
);
