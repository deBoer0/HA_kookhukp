import type { Connection } from "home-assistant-js-websocket";
import { createRoot, type Root } from "react-dom/client";
import { App } from "./App";
import { Storage } from "./storage";
import styles from "./styles.css?inline";
import { Sync } from "./sync";

/** One for as long as Home Assistant is open, also when the panel is not. */
let sync: Sync | undefined;

/** The app as a page of Home Assistant, which is how the companion app shows it. */
class KookhulpPanel extends HTMLElement {
  private root?: Root;
  private _hass?: { connection: Connection };
  private _narrow = false;

  set hass(hass: { connection: Connection }) {
    const first = !this._hass;
    this._hass = hass;
    if (first) {
      this.render();
    }
  }

  set narrow(narrow: boolean) {
    this._narrow = narrow;
    this.render();
  }

  connectedCallback() {
    this.render();
  }

  disconnectedCallback() {
    this.root?.unmount();
    this.root = undefined;
  }

  private render() {
    const connection = this._hass?.connection;
    if (!connection || !this.isConnected) {
      return;
    }
    if (!sync) {
      sync = new Sync(new Storage(), async () => connection, { ownsConnection: false });
      void sync.start();
    }
    this.root ??= createRoot(this.shadowRoot ?? this.attachShadow({ mode: "open" }));
    this.root.render(
      <>
        <style>{styles}</style>
        <App sync={sync} onMenu={this._narrow ? this.openMenu : undefined} />
      </>,
    );
  }

  private openMenu = () => {
    this.dispatchEvent(new CustomEvent("hass-toggle-menu", { bubbles: true, composed: true }));
  };
}

if (!customElements.get("kookhulp-panel")) {
  customElements.define("kookhulp-panel", KookhulpPanel);
}
