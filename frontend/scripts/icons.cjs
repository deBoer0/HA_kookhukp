// Draws the PNG icons from icon.svg. Run with: node scripts/icons.cjs
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { chromium } = require("playwright");

const root = join(__dirname, "..");
const svg = readFileSync(join(root, "icon.svg"), "utf8");
const brand = join(root, "../custom_components/kookhulp/brand");

const icons = [
  { path: join(root, "public/icon-192.png"), size: 192, radius: "22%" },
  { path: join(root, "public/icon-512.png"), size: 512, radius: "22%" },
  // Android cuts this one into its own shape, so it fills the whole square.
  { path: join(root, "public/icon-maskable-512.png"), size: 512, radius: "0" },
  { path: join(brand, "icon.png"), size: 256, radius: "22%" },
  { path: join(brand, "icon@2x.png"), size: 512, radius: "22%" },
];

(async () => {
  const browser = await chromium.launch();
  for (const { path, size, radius } of icons) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(
      `<style>body{margin:0}svg{display:block;width:100vw;border-radius:${radius}}</style>${svg}`,
    );
    await page.screenshot({ path, omitBackground: true });
    await page.close();
  }
  await browser.close();
})();
