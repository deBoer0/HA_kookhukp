import { useEffect, useState } from "react";
import { today } from "./dates";
import { Field, SaveButton } from "./fields";
import type { LocalTime, Settings as Saved } from "./model";
import { Header, NoData, useShell } from "./shell";

const MEALS: [LocalTime, string][] = [
  ["breakfast", "Ontbijt"],
  ["lunch", "Lunch"],
  ["dinner", "Avondeten"],
];
const REMINDERS: [LocalTime, string][] = [
  ["remind_at", "Eerste melding"],
  ["remind_again_at", "Nog een keer, als het er dan nog in ligt"],
];

const timesOf = ({ meal_times, remind_at, remind_again_at = "22:00" }: Saved) => ({
  ...meal_times,
  remind_at,
  remind_again_at,
});

/** What Home Assistant has its own page for. This is only in the app on one phone. */
export function Settings() {
  const { state } = useShell();
  const saved = state.cookbook?.settings[0];
  return saved ? (
    <Form saved={saved} />
  ) : (
    <div className="page">
      <Header title="Instellingen" withBack />
      <main>
        <NoData />
      </main>
    </div>
  );
}

function Form({ saved }: { saved: Saved }) {
  const { sync, phone, back, showToast } = useShell();
  const [times, setTimes] = useState(() => timesOf(saved));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const allowed = useAllowed();

  const save = async () => {
    if (Object.values(times).some((time) => !time)) {
      setProblem("Vul alle tijden in.");
      return;
    }
    setBusy(true);
    try {
      await sync.request({ type: "kookhulp/settings/save", ...times });
      back();
      showToast({ text: "Instellingen opgeslagen." });
    } catch {
      setProblem("Opslaan is niet gelukt. Probeer het opnieuw.");
      setBusy(false);
    }
  };

  const fields = (rows: [LocalTime, string][]) =>
    rows.map(([key, label]) => (
      <Field key={key} label={label}>
        {(id) => (
          <input
            id={id}
            type="time"
            value={times[key]}
            onChange={(event) => setTimes({ ...times, [key]: event.target.value })}
          />
        )}
      </Field>
    ));

  return (
    <div className="page">
      <Header title="Instellingen" withBack>
        <SaveButton busy={busy} onClick={() => void save()} />
      </Header>
      <main>
        {problem && (
          <p className="notice warning" role="alert">
            {problem}
          </p>
        )}
        {!allowed && (
          <div className="notice warning">
            <p>Meldingen staan uit. Je krijgt dan geen bericht als er iets uit de vriezer moet.</p>
            <button type="button" className="primary" onClick={phone?.openNotificationSettings}>
              Meldingen aanzetten
            </button>
          </div>
        )}
        <h2 className="spaced">Wanneer eet je?</h2>
        {fields(MEALS)}
        <h2 className="spaced">Ontdooien</h2>
        <p className="hint">
          Moet er iets uit de vriezer voor een geplande maaltijd, dan krijg je op deze tijden een
          melding. Ligt het er dan nog in, dan komt er ook een op het laatste moment.
        </p>
        {fields(REMINDERS)}
        <Backup />
      </main>
    </div>
  );
}

/** Keep a copy of everything, or go back to one. */
function Backup() {
  const { sync, phone, showToast } = useShell();
  const [step, setStep] = useState<"" | "sure" | "busy">("");
  const [problem, setProblem] = useState("");

  const save = async () => {
    setProblem("");
    try {
      if (await phone?.saveBackup(`kookhulp-back-up-${today()}.db`)) {
        showToast({ text: "Back-up gemaakt." });
      }
    } catch {
      setProblem("De back-up is niet gelukt. Kies een andere plek en probeer het opnieuw.");
    }
  };

  const restore = async () => {
    setProblem("");
    setStep("busy");
    try {
      if (await phone?.restoreBackup()) {
        await sync.storage.clear();
        location.reload();
        return;
      }
    } catch (err) {
      const { code } = err as { code: string };
      setProblem(
        code === "newer_backup"
          ? "Deze back-up komt uit een nieuwere versie van Kookhulp. Werk de app eerst bij."
          : code === "invalid_backup"
            ? "Dit is geen back-up van Kookhulp, of hij is beschadigd. Er is niets veranderd."
            : "Terugzetten is niet gelukt. Er is niets veranderd.",
      );
    }
    setStep("");
  };

  return (
    <>
      <h2 className="spaced">Back-up</h2>
      <p className="hint">
        In een back-up staat alles: recepten, planning, voorraad en boodschappen. Bewaar hem niet
        alleen op deze telefoon, maar bijvoorbeeld ook in Google Drive.
      </p>
      {problem && (
        <p className="notice warning" role="alert">
          {problem}
        </p>
      )}
      {step === "sure" ? (
        <div className="notice warning">
          <p>Alles wat nu in de app staat, wordt vervangen door de back-up.</p>
          <div className="chips">
            <button type="button" className="primary" onClick={() => void restore()}>
              Back-up kiezen
            </button>
            <button type="button" className="text" onClick={() => setStep("")}>
              Annuleren
            </button>
          </div>
        </div>
      ) : (
        <div className="chips">
          <button type="button" className="secondary" onClick={() => void save()}>
            Back-up maken
          </button>
          <button
            type="button"
            className="secondary"
            disabled={step === "busy"}
            onClick={() => setStep("sure")}
          >
            {step === "busy" ? "Terugzetten…" : "Back-up terugzetten"}
          </button>
        </div>
      )}
    </>
  );
}

/** Look again when the user comes back from the settings of Android. */
function useAllowed(): boolean {
  const { phone } = useShell();
  const [allowed, setAllowed] = useState(() => phone?.notificationsAllowed() ?? true);
  useEffect(() => {
    const look = () => setAllowed(phone?.notificationsAllowed() ?? true);
    document.addEventListener("visibilitychange", look);
    window.addEventListener("focus", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("focus", look);
    };
  }, [phone]);
  return allowed;
}
