import { type FormEvent, useState } from "react";
import { newId, type Shop } from "./model";
import { requestProblem } from "./Recipes";
import { Header, Icon, icons, NoData, useShell } from "./shell";

/** Add, rename and remove the shops by which the shopping list is divided. */
export function Shops() {
  const { state, sync, showToast } = useShell();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const failed = (err: unknown) => {
    const { code } = err as { code: string };
    setProblem(
      code === "name_taken"
        ? "Er is al een winkel met deze naam."
        : code === "conflict"
          ? "Deze winkel is intussen door iemand anders gewijzigd. Probeer het opnieuw."
          : requestProblem(code),
    );
  };

  /** Returns whether it was saved. */
  const save = async (key: string, base_rev: number, typed: string): Promise<boolean> => {
    setBusy(true);
    setProblem(null);
    try {
      await sync.request({ type: "kookhulp/shop/save", key, base_rev, shop: { name: typed } });
      return true;
    } catch (err) {
      failed(err);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() && (await save(newId(), 0, name.trim()))) {
      setName("");
    }
  };

  const remove = async (shop: Shop) => {
    const type = "kookhulp/shop/set_removed";
    setProblem(null);
    try {
      await sync.request({ type, key: shop.id, removed: true });
    } catch (err) {
      failed(err);
      return;
    }
    setEditing(null);
    showToast({
      text: `${shop.name} verwijderd.`,
      undo: () => {
        sync.request({ type, key: shop.id, removed: false }).catch(failed);
      },
    });
  };

  return (
    <>
      <Header title="Winkels" withBack />
      <main>
        {problem && (
          <p className="notice warning" role="alert">
            {problem}
          </p>
        )}
        {!state.cookbook ? (
          <NoData />
        ) : (
          <>
            <p className="hint">
              Verwijder je een winkel, dan blijven de producten op de lijst staan, bij “Nog geen
              winkel”.
            </p>
            <form className="add" onSubmit={(event) => void add(event)}>
              <div className="fields">
                <input
                  className="name"
                  aria-label="Nieuwe winkel"
                  placeholder="Bijvoorbeeld bakker"
                  value={name}
                  maxLength={200}
                  enterKeyHint="done"
                  autoComplete="off"
                  onChange={(event) => setName(event.target.value)}
                />
                <button type="submit" className="primary" aria-label="Toevoegen" disabled={busy}>
                  <Icon path={icons.add} />
                </button>
              </div>
            </form>
            <ul aria-label="Winkels">
              {state.cookbook.shops.map((shop) =>
                editing === shop.id ? (
                  <EditShop
                    key={shop.id}
                    shop={shop}
                    busy={busy}
                    onSave={async (typed) => {
                      if (await save(shop.id, shop.rev, typed)) {
                        setEditing(null);
                      }
                    }}
                    onRemove={() => void remove(shop)}
                    onCancel={() => setEditing(null)}
                  />
                ) : (
                  <li key={shop.id}>
                    <button type="button" className="toggle" onClick={() => setEditing(shop.id)}>
                      <span className="label">
                        <span className="product">{shop.name}</span>
                      </span>
                      <span className="icon">
                        <Icon path={icons.edit} />
                      </span>
                    </button>
                  </li>
                ),
              )}
            </ul>
          </>
        )}
      </main>
    </>
  );
}

interface EditShopProps {
  shop: Shop;
  busy: boolean;
  onSave: (name: string) => Promise<void>;
  onRemove: () => void;
  onCancel: () => void;
}

function EditShop({ shop, busy, onSave, onRemove, onCancel }: EditShopProps) {
  const [name, setName] = useState(shop.name);
  return (
    <li className="editing">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) {
            void onSave(name.trim());
          }
        }}
      >
        <div className="fields">
          <input
            className="name"
            aria-label="Naam van de winkel"
            value={name}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="actions">
          <button type="button" className="text danger" disabled={busy} onClick={onRemove}>
            Verwijderen
          </button>
          <button type="button" className="text push" onClick={onCancel}>
            Annuleren
          </button>
          <button type="submit" className="primary" disabled={busy}>
            Opslaan
          </button>
        </div>
      </form>
    </li>
  );
}
