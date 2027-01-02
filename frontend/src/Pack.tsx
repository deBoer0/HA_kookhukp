import { useState } from "react";
import { fullDay, today } from "./dates";
import { describeAllergens, formatAllergens, formatNutrient, formatNutrition, NUTRIENTS } from "./facts";
import type { Barcode, PackFacts, Product } from "./model";
import { contentOf, type Food, lookUp, readContent, readVariety } from "./scan";
import { Icon, icons, useShell } from "./shell";

interface Props {
  barcode: Barcode;
  product: Product;
  /** For the page where someone changes the product. */
  onRemove?: () => void;
}

/** What is in the pack with one barcode. */
export function Pack({ barcode, product, onRemove }: Props) {
  const { state, sync, phone } = useShell();
  const [found, setFound] = useState<Food | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const { facts } = barcode;
  const summary = [
    facts?.nutrition?.kcal != null &&
      `${facts.nutrition.kcal} kcal per 100 ${facts.nutrition.per}`,
    facts && facts.allergens.length > 0 && `bevat ${formatAllergens(facts.allergens)}`,
  ].filter(Boolean);

  const fetchFacts = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const food = await lookUp(sync, phone, barcode.id);
      if (food && differences(barcode, product, food).length > 0) {
        setFound(food);
      } else {
        setMessage(
          food
            ? "Open Food Facts heeft niets anders dan wat hier staat."
            : "Open Food Facts heeft geen gegevens van deze barcode.",
        );
      }
    } catch (err) {
      setMessage(
        (err as { code?: string }).code === "offline"
          ? "Ophalen kan alleen met verbinding."
          : "Open Food Facts geeft nu geen antwoord. Probeer het later nog eens.",
      );
    }
    setBusy(false);
  };

  return (
    <details className="lot pack">
      <summary>
        <span className="label">
          <span className="product">
            {[barcode.variety ?? product.name, contentOf(barcode.size, product)]
              .filter(Boolean)
              .join(", ")}
          </span>
          <span className="person">{summary.join(" · ") || "Nog geen gegevens"}</span>
        </span>
        <Icon path={icons.next} />
      </summary>
      {found ? (
        <Choose {...{ barcode, product, found }} onDone={() => setFound(null)} />
      ) : (
        <>
          {facts && <Facts facts={facts} />}
          <p className="hint">Barcode {barcode.id}</p>
          {message && (
            <p className="notice" role="status">
              {message}
            </p>
          )}
          <div className="actions">
            {onRemove && (
              <button type="button" className="text danger" onClick={onRemove}>
                Barcode weghalen
              </button>
            )}
            <button
              type="button"
              className="secondary push"
              disabled={busy || (!phone && state.status !== "online")}
              onClick={() => void fetchFacts()}
            >
              {busy ? "Ophalen…" : facts ? "Opnieuw ophalen" : "Gegevens ophalen"}
            </button>
          </div>
        </>
      )}
    </details>
  );
}

function Facts({ facts }: { facts: PackFacts }) {
  const { nutrition, allergens, traces } = facts;
  return (
    <>
      {nutrition && (
        <table>
          <caption>Per 100 {nutrition.per}</caption>
          <tbody>
            {NUTRIENTS.map(([key, label, sub]) => {
              const value = nutrition[key];
              return value === null ? null : (
                <tr key={key} className={sub && "sub"}>
                  <th scope="row">{label}</th>
                  <td>{formatNutrient(key, value)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p>
        <strong>Allergenen:</strong>{" "}
        {allergens.length > 0 ? formatAllergens(allergens) : "niet ingevuld"}
      </p>
      {traces.length > 0 && (
        <p>
          <strong>Kan sporen bevatten van:</strong> {formatAllergens(traces)}
        </p>
      )}
      <p className="hint">
        Uit Open Food Facts, opgehaald op {fullDay(facts.day)}. Vrijwilligers vullen dat in, dus
        kijk bij een allergie altijd op de verpakking.
      </p>
    </>
  );
}

type Part = "variety" | "size" | "nutrition" | "allergens";

interface Difference {
  part: Part;
  label: string;
  now: string;
  found: string;
}

function differences(barcode: Barcode, product: Product, food: Food): Difference[] {
  const size = readContent(food.content, product);
  const { facts } = barcode;
  const rows: Difference[] = [
    {
      part: "variety",
      label: "Soort",
      now: barcode.variety ?? "",
      found: readVariety(food.name, product) ?? "",
    },
    {
      part: "size",
      label: "Inhoud",
      now: contentOf(barcode.size, product),
      found: contentOf(size, product),
    },
    {
      part: "nutrition",
      label: "Voedingswaarde",
      now: formatNutrition(facts?.nutrition ?? null),
      found: formatNutrition(food.facts?.nutrition ?? null),
    },
    {
      part: "allergens",
      label: "Allergenen",
      now: facts ? describeAllergens(facts) : "",
      found: food.facts ? describeAllergens(food.facts) : "",
    },
  ];
  // What they do not know does not take away what we have.
  return rows.filter(({ now, found }) => found && found !== now);
}

/** Nothing changes by itself: someone ticks what to take over. */
function Choose({
  barcode,
  product,
  found,
  onDone,
}: {
  barcode: Barcode;
  product: Product;
  found: Food;
  onDone: () => void;
}) {
  const { state, sync, showToast } = useShell();
  const rows = differences(barcode, product, found);
  const [chosen, setChosen] = useState<ReadonlySet<Part>>(
    // The name on a pack is often longer than what people call it.
    () => new Set(rows.flatMap(({ part, now }) => (!now && part !== "variety" ? [part] : []))),
  );

  const save = () => {
    const { id, product_id, size, variety } = barcode;
    const newVariety = chosen.has("variety") ? readVariety(found.name, product) : variety;
    if (chosen.has("variety") || chosen.has("size")) {
      sync.change({
        ...{ type: "barcode", id, product_id, variety: newVariety },
        size: chosen.has("size") ? readContent(found.content, product) : size,
      });
    }
    if (variety && newVariety !== variety) {
      // Otherwise an empty pack would not be found in the stock any more.
      for (const lot of state.cookbook!.stock) {
        if (lot.product_id === product_id && lot.variety === variety) {
          sync.change({ type: "stock_edit", id: lot.id, variety: newVariety });
        }
      }
    }
    if (found.facts && (chosen.has("nutrition") || chosen.has("allergens"))) {
      const from = (part: Part) => (chosen.has(part) ? found.facts : barcode.facts);
      const allergens = from("allergens");
      sync.change({
        type: "barcode_facts",
        id,
        facts: {
          day: today(),
          nutrition: from("nutrition")?.nutrition ?? null,
          allergens: allergens?.allergens ?? [],
          traces: allergens?.traces ?? [],
        },
      });
    }
    showToast({ text: "Overgenomen." });
    onDone();
  };

  return (
    <>
      <p className="hint">Open Food Facts heeft dit. Vink aan wat je wilt overnemen.</p>
      {rows.map(({ part, label, now, found: value }) => (
        <label key={part} className="check take-over">
          <input
            type="checkbox"
            checked={chosen.has(part)}
            onChange={() => {
              const parts = new Set(chosen);
              if (!parts.delete(part)) {
                parts.add(part);
              }
              setChosen(parts);
            }}
          />
          <span>
            <strong>{label}</strong>
            <span>{value}</span>
            {now && <span className="person">Nu: {now}</span>}
          </span>
        </label>
      ))}
      <div className="actions">
        <button type="button" className="text push" onClick={onDone}>
          Annuleren
        </button>
        <button type="button" className="primary" disabled={chosen.size === 0} onClick={save}>
          Overnemen
        </button>
      </div>
    </>
  );
}
