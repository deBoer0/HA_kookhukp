import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Cook } from "./Cook";
import { Leftover } from "./Leftovers";
import { ImportRecipe } from "./ImportRecipe";
import { EditMeal, MakeList, Planning } from "./Planning";
import { EditProduct, Products } from "./Products";
import { PutAway } from "./PutAway";
import { EditRecipe } from "./RecipeForm";
import { RecipePage, Recipes } from "./Recipes";
import { Scan } from "./ScanPage";
import { Shopping } from "./Shopping";
import { Shops } from "./Shops";
import { Settings } from "./Settings";
import { Icon, icons, type Phone, type Shell, ShellContext, type Toast, type View } from "./shell";
import { Stock, StockProduct } from "./Stock";
import type { Sync } from "./sync";
import { WeeklyProducts } from "./WeeklyProducts";

interface Props {
  sync: Sync;
  onLogin?: () => void;
  onMenu?: () => void;
  phone?: Phone;
}

export function App({ sync, onLogin, onMenu, phone }: Props) {
  const state = useSyncExternalStore(sync.subscribe, sync.getState);
  const { view, navigate, back } = useNavigation();
  const [toast, setToast] = useState<Toast | null>(null);

  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 7000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  const shell = useMemo<Shell>(
    () => ({ sync, state, showToast: setToast, navigate, back, onMenu, phone }),
    [sync, state, navigate, back, onMenu, phone],
  );
  const tab = tabOf(view);
  // Going from tab to tab does not make the way back longer.
  const atTab = ["shopping", "planning", "stock", "recipes"].includes(view.page);
  const hasData = state.pending > 0 || state.items.length > 0 || state.cookbook !== null;

  return (
    <ShellContext value={shell}>
      <div className="app">
        {(state.problem || (state.status === "login" && onLogin)) && (
          <div className="notices">
            {state.problem === "storage" && (
              <p className="notice warning" role="alert">
                {phone
                  ? "Deze telefoon kan niets bewaren. Maak ruimte vrij en open de app opnieuw."
                  : "Deze telefoon kan niets bewaren. Zonder bereik gaan wijzigingen verloren zodra je de app sluit."}
              </p>
            )}
            {state.problem === "rejected" && (
              <p className="notice warning" role="alert">
                Een wijziging is geweigerd en niet opgeslagen. Controleer de lijst.
              </p>
            )}
            {state.status === "login" && onLogin && (
              <div className="notice">
                <p>
                  {hasData
                    ? "Je bent uitgelogd. Je lijst, recepten en wijzigingen blijven op deze telefoon staan."
                    : "Log in met je eigen Home Assistant-account om de lijst en recepten te delen."}
                </p>
                <button type="button" className="primary" onClick={onLogin}>
                  Inloggen
                </button>
              </div>
            )}
          </div>
        )}

        {phone && state.status === "offline" && (
          <div className="notices">
            <p className="notice warning" role="alert">
              Kookhulp kan de gegevens niet openen. Sluit de app en open hem opnieuw.
            </p>
          </div>
        )}

        <Page view={view} />

        {!/^(?:edit|import)/.test(view.page) && view.page !== "settings" && (
          <nav>
            <Tab
              label="Boodschappen"
              icon={icons.cart}
              active={tab === "shopping"}
              onClick={() => navigate({ page: "shopping" }, atTab)}
            />
            <Tab
              label="Planning"
              icon={icons.calendar}
              active={tab === "planning"}
              onClick={() => navigate({ page: "planning" }, atTab)}
            />
            <Tab
              label="Voorraad"
              icon={icons.stock}
              active={tab === "stock"}
              onClick={() => navigate({ page: "stock" }, atTab)}
            />
            <Tab
              label="Recepten"
              icon={icons.recipes}
              active={tab === "recipes"}
              onClick={() => navigate({ page: "recipes" }, atTab)}
            />
          </nav>
        )}

        {toast && (
          <div className="toast" role="status">
            <span>{toast.text}</span>
            {toast.undo && (
              <button
                type="button"
                onClick={() => {
                  toast.undo?.();
                  setToast(null);
                }}
              >
                Ongedaan maken
              </button>
            )}
          </div>
        )}
      </div>
    </ShellContext>
  );
}

function tabOf({ page }: View): "shopping" | "planning" | "stock" | "recipes" {
  if (["shopping", "put-away", "shops"].includes(page)) {
    return "shopping";
  }
  if (["stock", "stock-product", "leftover", "scan"].includes(page)) {
    return "stock";
  }
  return ["planning", "weekly", "make-list", "edit-meal", "cook"].includes(page) ? "planning" : "recipes";
}

function Page({ view }: { view: View }) {
  switch (view.page) {
    case "shopping":
      return <Shopping />;
    case "shops":
      return <Shops />;
    case "settings":
      return <Settings />;
    case "put-away":
      return <PutAway />;
    case "stock":
      return <Stock />;
    case "scan":
      return <Scan mode={view.mode} />;
    case "stock-product":
      return <StockProduct key={view.id} id={view.id} />;
    case "leftover":
      return <Leftover key={view.id} id={view.id} />;
    case "cook":
      return <Cook key={view.id} id={view.id} />;
    case "recipes":
      return <Recipes kind={view.kind} />;
    case "products":
      return <Products />;
    case "recipe":
      return <RecipePage key={view.id} id={view.id} servings={view.servings} />;
    case "planning":
      return <Planning week={view.week} />;
    case "weekly":
      return <WeeklyProducts />;
    case "make-list":
      return <MakeList />;
    case "edit-meal":
      return <EditMeal key={view.id} id={view.id} start={view} />;
    case "edit-recipe":
      return (
        <EditRecipe
          key={view.id ?? view.copy ?? String(view.imported)}
          id={view.id}
          copy={view.copy}
          newId={view.new_id}
          kind={view.kind}
          imported={view.imported}
        />
      );
    case "import-recipe":
      return <ImportRecipe />;
    case "edit-product":
      return <EditProduct key={view.id} id={view.id} />;
  }
}

interface TabProps {
  label: string;
  icon: string;
  active: boolean;
  onClick: () => void;
}

function Tab({ label, icon, active, onClick }: TabProps) {
  return (
    <button type="button" aria-current={active ? "page" : undefined} onClick={onClick}>
      <Icon path={icon} />
      {label}
    </button>
  );
}

interface Place {
  view: View;
  scroll: number;
  /** Number of pages of the app behind this one. */
  depth: number;
}

const START: Place = { view: { page: "shopping" }, scroll: 0, depth: 0 };

const readPlace = (): Place => (history.state as { kookhulp?: Place } | null)?.kookhulp ?? START;

/**
 * Let the back button of the phone go through the pages of the app.
 *
 * The address stays the same: inside Home Assistant it is not ours, and a page
 * that is loaded again has to work without a connection.
 */
function useNavigation() {
  const [place, setPlace] = useState(readPlace);

  useEffect(() => {
    const onPopState = () => setPlace(readPlace());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useLayoutEffect(() => {
    // Without the braces React gets what scrollTo returns: a promise in new browsers.
    window.scrollTo(0, place.scroll);
  }, [place]);

  const navigate = useCallback((view: View, replace = false) => {
    const current = readPlace();
    const store = (next: Place) => ({ ...history.state, kookhulp: next });
    const next = { view, scroll: 0, depth: current.depth + (replace ? 0 : 1) };
    if (replace) {
      history.replaceState(store(next), "");
    } else {
      history.replaceState(store({ ...current, scroll: window.scrollY }), "");
      history.pushState(store(next), "");
    }
    setPlace(next);
  }, []);

  const back = useCallback(() => {
    if (readPlace().depth > 0) {
      history.back();
    } else {
      navigate({ page: "recipes" }, true);
    }
  }, [navigate]);

  return { view: place.view, navigate, back };
}
