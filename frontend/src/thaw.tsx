import { useState } from "react";
import { DEFAULT_THAW_HOURS, type Thaw } from "./allocation";
import { formatSize } from "./amounts";
import { shortDay, toDay, today } from "./dates";
import { Field } from "./fields";
import { newId, type Product } from "./model";
import { requestProblem } from "./Recipes";
import { useShell } from "./shell";

const HOURS: [string, number][] = [
  ["Niet nodig", 0],
  ["8 uur", 8],
  ["12 uur", 12],
  ["24 uur", 24],
  ["48 uur", 48],
  ["72 uur", 72],
];

/** Ask once per product how long it takes. */
export function ThawTime({ product }: { product: Product }) {
  const { sync } = useShell();
  const [problem, setProblem] = useState<string | null>(null);

  const save = async (thaw_hours: number) => {
    const { name, unit, units, aliases, substitutes } = product;
    try {
      await sync.request({
        type: "kookhulp/product/save",
        key: product.id,
        base_rev: product.rev,
        product: { name, unit, units, aliases, substitutes, thaw_hours },
        new_products: [],
      });
    } catch (err) {
      setProblem(requestProblem((err as { code: string }).code));
    }
  };

  return (
    <div className="notice">
      <strong>Hoe lang moet {product.name} ontdooien in de koelkast?</strong>
      <div className="chips">
        {HOURS.map(([label, hours]) => (
          <button key={hours} type="button" className="chip" onClick={() => void save(hours)}>
            {label}
          </button>
        ))}
      </div>
      {problem ? (
        <p className="hint urgent">{problem}</p>
      ) : (
        <p className="hint">
          Reken voor een groot stuk vlees, zoals een rollade, op 24 uur per 1 à 1,5 kilo. Tot je dit
          kiest, rekent de app met {DEFAULT_THAW_HOURS} uur.
        </p>
      )}
    </div>
  );
}

export const thawNames = (thaw: Thaw) =>
  thaw.parts
    .map(({ lot, product, amount }) => {
      const taken = amount ?? lot.amount;
      return taken === null ? product.name : `${product.name} (${formatSize(taken, product.unit)})`;
    })
    .join(", ");

export function thawDeadline({ latest }: Thaw): string {
  if (latest <= new Date()) {
    return "ontdooit niet meer op tijd in de koelkast";
  }
  const day = toDay(latest);
  const time = latest.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
  return `uiterlijk ${day === today() ? "vandaag" : shortDay(day)} om ${time}`;
}

/** Tell what has to come out of the freezer, and confirm that it did. */
export function ThawLine({ thaw }: { thaw: Thaw }) {
  const { sync, showToast } = useShell();
  const [confirming, setConfirming] = useState(false);
  const [bestBefore, setBestBefore] = useState("");

  const confirm = () => {
    for (const { lot, amount } of thaw.parts) {
      sync.change({
        type: "stock_move",
        id: lot.id,
        new_id: newId(),
        amount,
        place: "fridge",
        best_before: bestBefore || null,
      });
    }
    showToast({ text: "Geregeld. Het ligt nu in de koelkast." });
  };

  return (
    <div className="thaw">
      <p className={thaw.latest <= new Date() ? "person urgent" : "person"}>
        <strong>Uit de vriezer:</strong> {thawNames(thaw)}, {thawDeadline(thaw)}
      </p>
      {confirming ? (
        <>
          <Field label="Nu houdbaar tot (mag leeg)">
            {(field) => (
              <input
                id={field}
                type="date"
                min={today()}
                value={bestBefore}
                onChange={(event) => setBestBefore(event.target.value)}
              />
            )}
          </Field>
          <div className="actions">
            <button type="button" className="text push" onClick={() => setConfirming(false)}>
              Annuleren
            </button>
            <button type="button" className="primary" onClick={confirm}>
              Naar de koelkast
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="secondary" onClick={() => setConfirming(true)}>
          Ligt eruit
        </button>
      )}
    </div>
  );
}
