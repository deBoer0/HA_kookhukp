import { type FormEvent, useState } from "react";
import { addDays, shortDay, today } from "./dates";
import { Field } from "./fields";
import { type Lot, newId, type Place, type StockChange } from "./model";
import { servings } from "./Recipes";
import { Header, Icon, icons, NoData, useShell } from "./shell";
import { PlaceChips } from "./Stock";

/** Leftovers, and what is ready to eat. */
export interface NewLeftover {
  servings: number;
  place: Place;
  best_before: string;
}

/** What the Voedingscentrum advises: two days, or three months in the freezer. */
const usualDate = (place: Place) =>
  place === "fridge" ? addDays(today(), 2) : place === "freezer" ? addDays(today(), 90) : "";

export const newLeftover = (count: number): NewLeftover => ({
  servings: count,
  place: "fridge",
  best_before: usualDate("fridge"),
});

export const toLeftoverOp = (
  id: string,
  name: string,
  { servings: amount, place, best_before }: NewLeftover,
): StockChange => ({
  type: "stock_add",
  id,
  product_id: null,
  name: name.slice(0, 200),
  size: null,
  amount,
  place,
  best_before: best_before || null,
});

export const formatServings = ({ amount }: Lot) => (amount === null ? "in huis" : servings(amount));

interface CountProps {
  value: number;
  onChange: (value: number) => void;
}

function Count({ value, onChange }: CountProps) {
  return (
    <div className="stepper" role="group" aria-label="Porties over">
      <button
        type="button"
        className="icon"
        aria-label="Eén portie minder"
        disabled={value <= 0}
        onClick={() => onChange(Math.max(0, value - 1))}
      >
        <Icon path={icons.remove} />
      </button>
      <output>{value === 0 ? "Niets" : servings(value)}</output>
      <button
        type="button"
        className="icon"
        aria-label="Eén portie meer"
        onClick={() => onChange(value + 1)}
      >
        <Icon path={icons.add} />
      </button>
    </div>
  );
}

interface LeftoverFieldsProps {
  value: NewLeftover;
  onChange: (value: NewLeftover) => void;
}

/** How much, where, and until when. */
export function LeftoverFields({ value, onChange }: LeftoverFieldsProps) {
  return (
    <>
      <Count value={value.servings} onChange={(count) => onChange({ ...value, servings: count })} />
      {value.servings > 0 && (
        <>
          <div className="chips" role="group" aria-label="Plek">
            <PlaceChips
              value={value.place}
              onChange={(place) => onChange({ ...value, place, best_before: usualDate(place) })}
            />
          </div>
          <Field label="Houdbaar tot">
            {(id) => (
              <input
                id={id}
                type="date"
                value={value.best_before}
                onChange={(event) => onChange({ ...value, best_before: event.target.value })}
              />
            )}
          </Field>
        </>
      )}
    </>
  );
}

export function AddLeftover({ onDone }: { onDone: () => void }) {
  const { sync, showToast } = useShell();
  const [name, setName] = useState("");
  const [value, setValue] = useState(() => newLeftover(1));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || value.servings === 0) {
      return;
    }
    const id = newId();
    sync.change(toLeftoverOp(id, name.trim(), value));
    showToast({
      text: `${name.trim()} toegevoegd.`,
      undo: () => sync.change({ type: "stock_remove", ids: [id] }),
    });
    onDone();
  };

  return (
    <form className="lot" onSubmit={submit}>
      <Field label="Wat is het?">
        {(id) => (
          <input
            id={id}
            placeholder="Bijvoorbeeld tomatensoep"
            value={name}
            maxLength={200}
            autoFocus
            autoComplete="off"
            enterKeyHint="done"
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <LeftoverFields value={value} onChange={setValue} />
      <div className="actions">
        <button type="button" className="text push" onClick={onDone}>
          Annuleren
        </button>
        <button type="submit" className="primary" disabled={!name.trim() || value.servings === 0}>
          Opslaan
        </button>
      </div>
    </form>
  );
}

export function Leftover({ id }: { id: string }) {
  const { state, sync, showToast, back } = useShell();
  const lot = state.cookbook?.stock.find((row) => row.id === id);
  if (!lot) {
    return (
      <>
        <Header title="Voorraad" withBack />
        <main>{state.cookbook ? <p className="empty">Dit is op.</p> : <NoData />}</main>
      </>
    );
  }
  const amount = lot.amount ?? 1;

  const setAmount = (count: number) => {
    sync.change({ type: "stock_change", id, amount: count - amount });
    if (count === 0) {
      back();
      showToast({
        text: `${lot.name} is op.`,
        undo: () => sync.change({ type: "stock_change", id, amount }),
      });
    }
  };
  const edit = (values: { place?: Place; best_before?: string | null }) =>
    sync.change({ type: "stock_edit", id, ...values });

  return (
    <>
      <Header title={lot.name ?? ""} withBack />
      <main>
        <section className="lot">
          <Count value={amount} onChange={setAmount} />
          <div className="chips" role="group" aria-label="Plek">
            <PlaceChips
              value={lot.place}
              onChange={(place) => {
                // The three months of the freezer do not hold in the refrigerator.
                if (place !== lot.place) {
                  edit({ place, best_before: usualDate(place) || null });
                }
              }}
            />
          </div>
          {lot.place === "freezer" && amount > 1 && (
            <button
              type="button"
              className="text"
              onClick={() =>
                sync.change({
                  type: "stock_move",
                  id,
                  new_id: newId(),
                  amount: 1,
                  place: "fridge",
                  best_before: usualDate("fridge"),
                })
              }
            >
              Eén portie naar de koelkast
            </button>
          )}
          {lot.thawed_on && <p className="hint">Ontdooid op {shortDay(lot.thawed_on)}</p>}
          <Field label="Houdbaar tot">
            {(field) => (
              <input
                id={field}
                type="date"
                value={lot.best_before ?? ""}
                onChange={(event) => edit({ best_before: event.target.value || null })}
              />
            )}
          </Field>
          <div className="actions">
            <button type="button" className="text danger" onClick={() => setAmount(0)}>
              Dit is op
            </button>
          </div>
        </section>
      </main>
    </>
  );
}
