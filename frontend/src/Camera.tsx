import { type FormEvent, useEffect, useRef, useState } from "react";
import { readCode } from "./scan";
import { Icon, icons } from "./shell";

/** Only known by browsers on Android. */
type Light = { torch?: boolean };

/** How long a code has to be out of sight before it counts as the next pack. */
const AWAY = 1200;
const WIDTH = 960;

const problemOf = (err: unknown) => {
  const { name = "" } = (err ?? {}) as { name?: string };
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Kookhulp mag de camera niet gebruiken. Geef toestemming bij de instellingen van de telefoon, of maak een foto van de barcode.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "Er is geen camera gevonden. Typ de cijfers onder de barcode.";
  }
  return "De camera start niet. Maak een foto van de barcode, of typ de cijfers.";
};

const NOT_LIVE =
  "Op dit adres kan de camera niet meekijken, want dat staat de telefoon alleen via https toe. Een foto van de barcode maken kan wel.";

/** A photo of a phone is far larger than needed. */
async function toPixels(file: File): Promise<ImageData> {
  const photo = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(photo.width, photo.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(photo.width * scale);
  canvas.height = Math.round(photo.height * scale);
  const context = canvas.getContext("2d")!;
  context.drawImage(photo, 0, 0, canvas.width, canvas.height);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

interface Props {
  /** While someone is filling in a form. */
  paused: boolean;
  onCode: (code: string) => void;
}

/** Shows what the camera sees, and tells which barcode is in it. */
export function Camera({ paused, onCode }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const [visible, setVisible] = useState(document.visibilityState !== "hidden");
  const [problem, setProblem] = useState<string | null>(null);
  const [flash, setFlash] = useState(0);
  const [track, setTrack] = useState<MediaStreamTrack | null>(null);
  const [light, setLight] = useState(false);
  const latest = useRef({ paused, onCode });
  latest.current = { paused, onCode };

  const canLive = Boolean(navigator.mediaDevices?.getUserMedia);

  const found = (code: string) => {
    navigator.vibrate?.(60);
    setFlash((count) => count + 1);
    latest.current.onCode(code);
  };

  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);

  // Android takes the camera away from an app that nobody sees, so start again then.
  useEffect(() => {
    if (!canLive || !visible) {
      return;
    }
    setProblem(null);
    let active = true;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout>;

    const start = async () => {
      const [{ findCode, load }, opened] = await Promise.all([
        import("./reader"),
        navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: "environment",
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        }).then((result) => {
          stream = result;
          if (!active) {
            stop();
          }
          return result;
        }),
      ]);
      await load();
      const element = video.current;
      if (!active || !element) {
        stop();
        return;
      }
      element.srcObject = opened;
      await element.play();
      if (!active) {
        return;
      }
      const [camera] = opened.getVideoTracks();
      const canLight = (camera?.getCapabilities?.() as Light | undefined)?.torch;
      setTrack(camera && canLight ? camera : null);
      setLight(false);

      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      let before: string | null = null;
      let shown: string | null = null;
      let seenAt = 0;

      const look = async () => {
        const { videoWidth, videoHeight } = element;
        if (videoWidth > 0) {
          const scale = Math.min(1, WIDTH / Math.max(videoWidth, videoHeight));
          canvas.width = Math.round(videoWidth * scale);
          canvas.height = Math.round(videoHeight * scale);
          context.drawImage(element, 0, 0, canvas.width, canvas.height);
          const code = await findCode(context.getImageData(0, 0, canvas.width, canvas.height));
          if (!active) {
            return;
          }
          const now = Date.now();
          if (shown && code !== shown && now - seenAt > AWAY) {
            shown = null;
          }
          if (code && code === shown) {
            seenAt = now;
          } else if (code && code === before && !latest.current.paused) {
            // Twice the same, because one blurry picture can give a wrong digit.
            shown = code;
            seenAt = now;
            found(code);
          }
          before = code;
        }
        timer = setTimeout(() => void look().catch(fail), 100);
      };
      await look();
    };

    const stop = () => stream?.getTracks().forEach((row) => row.stop());
    const fail = (err: unknown) => {
      stop();
      if (active) {
        console.warn("Kookhulp: no camera", err);
        setTrack(null);
        setProblem(problemOf(err));
      }
    };
    start().catch(fail);

    return () => {
      active = false;
      clearTimeout(timer);
      stop();
      setTrack(null);
    };
  }, [canLive, visible]);

  const readPhoto = async (file: File) => {
    try {
      const { findCode, load } = await import("./reader");
      await load();
      const code = await findCode(await toPixels(file));
      if (code) {
        found(code);
      } else {
        setProblem("Op deze foto is geen barcode te lezen. Maak er een van dichtbij, met genoeg licht.");
      }
    } catch {
      setProblem("Deze foto is niet te lezen. Typ de cijfers onder de barcode.");
    }
  };

  const message = problem ?? (canLive ? null : NOT_LIVE);
  return (
    <section className="camera" aria-label="Camera" hidden={paused}>
      {!message && (
        <div className="view">
          <video ref={video} muted playsInline autoPlay />
          <span className="aim" aria-hidden="true" />
          {flash > 0 && <span key={flash} className="flash" aria-hidden="true" />}
          {track && (
            <button
              type="button"
              className="icon"
              aria-label="Lamp"
              aria-pressed={light}
              onClick={() => {
                const wanted: Light = { torch: !light };
                track
                  .applyConstraints({ advanced: [wanted as MediaTrackConstraintSet] })
                  .then(() => setLight(!light))
                  .catch(() => setTrack(null));
              }}
            >
              <Icon path={icons.light} />
            </button>
          )}
        </div>
      )}
      {message && (
        <div className="notice">
          <p>{message}</p>
          <label className="secondary">
            Foto maken
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(event) => {
                const file = event.target.files?.[0];
                // So the same file can be chosen again.
                event.target.value = "";
                if (file) {
                  void readPhoto(file);
                }
              }}
            />
          </label>
        </div>
      )}
      <TypeCode onCode={onCode} />
    </section>
  );
}

function TypeCode({ onCode }: Pick<Props, "onCode">) {
  const [text, setText] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);
  if (text === null) {
    return (
      <button type="button" className="text" onClick={() => setText("")}>
        Cijfers typen
      </button>
    );
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const code = readCode(text);
    setWrong(!code);
    if (code) {
      setText(null);
      onCode(code);
    }
  };
  return (
    <form onSubmit={submit}>
      <div className="bar">
        <input
          className="grow"
          aria-label="Cijfers onder de barcode"
          placeholder="Cijfers onder de barcode"
          inputMode="numeric"
          value={text}
          maxLength={20}
          autoFocus
          autoComplete="off"
          enterKeyHint="done"
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit" className="primary">
          Zoek
        </button>
      </div>
      {wrong && (
        <p className="hint urgent" role="alert">
          Dit klopt niet. Neem alle 8 of 13 cijfers over.
        </p>
      )}
    </form>
  );
}
