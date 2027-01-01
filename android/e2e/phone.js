// Uses the app on an emulator: plan chicken from the freezer, get the reminder while the
// app is closed, press its button, and get one again after the phone restarts.
// Needs a debug build, and adb with one emulator. Run with: node android/e2e/phone.js
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { _android } = require("playwright");

const PKG = "nl.kookhulp.app";
const APK = join(__dirname, "../app/build/outputs/apk/debug/app-debug.apk");
const SHOTS = join(__dirname, "screenshots");

const adb = (...args) =>
  execFileSync("adb", args, { encoding: "buffer", maxBuffer: 1e8 });
const shell = (command) => adb("shell", command).toString();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const shot = (name) => writeFileSync(join(SHOTS, `${name}.png`), adb("exec-out", "screencap", "-p"));

/** Show what there is to know when something goes wrong. */
function report() {
  shot("failed");
  shell("uiautomator dump /sdcard/ui.xml || true");
  const texts = shell("cat /sdcard/ui.xml || true").matchAll(/ (?:text|content-desc)="([^"]+)"/g);
  console.log("On the screen:", [...texts].map(([, text]) => text).join(" | "));
  console.log(shell("dumpsys activity activities | grep -i resumed || true"));
  console.log(shell(`dumpsys alarm | grep -A4 ${PKG} | head -40 || true`));
  console.log(shell("logcat -d -b crash | tail -80"));
  console.log(shell(`logcat -d | grep -iE "kookhulp|python" | grep -vE "AppsFilter|nativeloader|audit|ApkAssets" | tail -80 || true`));
}

async function until(what, check, seconds = 60) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const result = await check();
    if (result) {
      console.log(`ok: ${what}`);
      return result;
    }
    await sleep(1000);
  }
  report();
  throw new Error(`Not seen in time: ${what}`);
}

/** The text of our notifications. */
const notifications = () =>
  shell("dumpsys notification --noredact")
    .split("NotificationRecord(")
    .slice(1)
    .filter((record) => record.includes(`pkg=${PKG}`))
    .map((record) => /android\.title=\S+ \((.*)\)/.exec(record)?.[1] ?? "")
    .join("\n");

function tap(text) {
  shell("uiautomator dump /sdcard/ui.xml");
  const xml = shell("cat /sdcard/ui.xml");
  // The home screen of a slow emulator can hang, and the message about that is in the way.
  if (text !== "Wait" && xml.includes("Pixel Launcher isn't responding")) {
    tap("Wait");
    return false;
  }
  const node = [...xml.matchAll(/<node [^>]*>/g)]
    .map(([tag]) => tag)
    .find((tag) => tag.toLowerCase().includes(`text="${text.toLowerCase()}"`));
  const bounds = node && /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node);
  if (!bounds) {
    return false;
  }
  const [x1, y1, x2, y2] = bounds.slice(1).map(Number);
  shell(`input tap ${(x1 + x2) / 2} ${(y1 + y2) / 2}`);
  return true;
}

/** The time on the phone, some minutes from now. */
function clock(minutes) {
  const [hours, mins] = shell("date +%H:%M").trim().split(":").map(Number);
  const total = (hours * 60 + mins + minutes) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

async function open() {
  shell(`am start -W -n ${PKG}/.MainActivity`);
  const [device] = await _android.devices();
  const view = await device.webView({ pkg: PKG });
  const page = await view.page();
  await page.getByRole("button", { name: "Voorraad" }).waitFor();
  return { device, page };
}

/** Ask the database something, next to what the screens ask. */
const ask = (page, message) =>
  page.evaluate(
    (text) =>
      new Promise((resolve) => {
        const id = -1 - Math.floor(Math.random() * 1e6);
        const original = window.kookhulpAnswer;
        window.kookhulpAnswer = (answered, answer) => {
          if (answered === id) {
            window.kookhulpAnswer = original;
            resolve(answer);
          } else {
            original(answered, answer);
          }
        };
        window.kookhulpAndroid.ask(id, text);
      }),
    JSON.stringify(message),
  );

const stock = async (page) =>
  (await ask(page, { type: "kookhulp/shopping/subscribe" })).result.stock.map(
    ({ place, amount }) => `${amount} ${place}`,
  );

const remindAt = (first, again) => ({
  type: "kookhulp/settings/save",
  remind_at: first,
  remind_again_at: again,
});

/** Close the app the way Android does to save memory. */
async function closeApp(device) {
  await device.close();
  shell("input keyevent HOME");
  await until("the app is closed", () => {
    shell(`am kill ${PKG}`);
    return shell(`pidof ${PKG} || true`).trim() === "";
  });
}

(async () => {
  mkdirSync(SHOTS, { recursive: true });
  adb("install", "-r", APK);
  shell("cmd package compile -m speed -f " + PKG);
  // The user gets this question the first time.
  console.log(shell(`am start -W -n ${PKG}/.MainActivity`));
  await until("the question about notifications", () => tap("Allow"), 90);

  let { device, page } = await open();
  await page.getByPlaceholder("Wat heb je nodig?").fill("Melk");
  await page.keyboard.press("Enter");
  await page.getByText("Melk", { exact: true }).first().waitFor();
  await sleep(1000);
  shot("1-shopping");

  const tomorrow = new Date(Date.now() + 86400_000 - new Date().getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
  const line = { product_id: "kip", amount: 500, unit: "g", note: "", optional: false };
  const recipe = { name: "Kip tandoori", servings: 2, minutes: null, method: "", source: "" };
  // Longer than until tomorrow, so it has to come out today whatever time it is.
  const chicken = { id: "kip", name: "Kip", unit: "g", thaw_hours: 47 };
  const lot = { product_id: "kip", size: 500, amount: 1500, place: "freezer" };
  const meal = { slot: "dinner", recipe_id: "r", name: "Kip tandoori", servings: 2 };
  for (const message of [
    { type: "kookhulp/recipe/save", key: "r", base_rev: 0, recipe: { ...recipe, ingredients: [line] }, new_products: [chicken] },
    { type: "kookhulp/shopping/apply", ops: [{ op_id: "1", type: "stock_add", id: "k", ...lot }] },
    { type: "kookhulp/meal/save", key: "m", base_rev: 0, meal: { ...meal, date: tomorrow } },
    remindAt(clock(2), clock(200)),
  ]) {
    assert.equal((await ask(page, message)).error, undefined);
  }
  assert.deepEqual(await stock(page), ["1500 freezer"]);
  await page.reload();
  await page.getByText("Melk", { exact: true }).first().waitFor();
  await page.getByRole("button", { name: "Planning" }).click();
  await page.getByText("Kip tandoori").first().waitFor();
  await sleep(1000);
  shot("2-planning");
  await page.getByRole("button", { name: "Instellingen" }).click();
  await sleep(1000);
  shot("3-settings");
  assert.equal(await page.getByText("Meldingen staan uit").count(), 0);

  await closeApp(device);
  await until("the reminder", () => notifications().includes("Haal uit de vriezer: Kip"), 200);
  shell("cmd statusbar expand-notifications");
  await sleep(2000);
  shot("4-reminder");
  await until("the button", () => tap("Ligt eruit"));
  await until("the confirmation", () => notifications().includes("Geregeld"));
  await sleep(1000);
  shot("5-arranged");
  shell("cmd statusbar collapse");

  ({ device, page } = await open());
  assert.deepEqual(await stock(page), ["1000 freezer", "500 fridge"]);
  console.log("ok: 500 g went to the refrigerator");

  // Another meal, and then the phone restarts before the reminder.
  const second = { ...meal, date: tomorrow, slot: "lunch" };
  await ask(page, { type: "kookhulp/meal/save", key: "n", base_rev: 0, meal: second });
  await ask(page, remindAt(clock(5), clock(200)));
  await device.close();
  shell("cmd notification cancel_all || true");
  // Give the phone time to write everything.
  await sleep(3000);
  adb("reboot");
  execFileSync("adb", ["wait-for-device"]);
  await until("the restart", () => {
    try {
      return shell("getprop sys.boot_completed").trim() === "1";
    } catch {
      return false;
    }
  }, 180);
  await until("the reminder after a restart", () => notifications().includes("Haal uit de vriezer: Kip"), 420);
  console.log("all done");
  process.exit(0);
})().catch((err) => {
  console.error(err);
  if (!err.message.startsWith("Not seen in time")) {
    report();
  }
  process.exit(1);
});
