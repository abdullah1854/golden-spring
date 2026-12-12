// Recreate the single, offline T3 Code theme with Node 24+.
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
const dir = import.meta.dirname;
const read = (p: string) => readFileSync(join(dir, p), "utf8").trim();

// Each row names the application role, the rice-paper value and the ink value.
const palette = {
  canvas: ["#fbf6ec", "#181517"],
  chrome: ["#f3eadb", "#1d191b"],
  toolbar: ["#f8efdf", "#221b1d"],
  toolbarForeground: ["#35211b", "#f8eddb"],
  toolbarBorder: ["#d8bd97", "#58423c"],
  toolbarControl: ["#fffaf1", "#33272a"],
  toolbarControlForeground: ["#3c2119", "#fbeedc"],
  toolbarControlHover: ["#eeddbf", "#46332e"],
  surface: ["#fffbf3", "#241f21"],
  surfaceRaised: ["#fffcf6", "#30272a"],
  surfaceOverlay: ["#fffcf6", "#2a2225"],
  text: ["#231610", "#faf1e4"],
  textMuted: ["#614c40", "#dccbbb"],
  border: ["#dfcaac", "#57433f"],
  input: ["#997757", "#a68567"],
  focus: ["#865509", "#f0c469"],
  accent: ["#8e1b1b", "#ffca80"],
  accentForeground: ["#fff8eb", "#311315"],
  secondary: ["#f3e6d1", "#392c2d"],
  secondaryForeground: ["#47271b", "#f9ebd8"],
  muted: ["#f3eada", "#30282a"],
  mutedForeground: ["#624b3a", "#d5c5b7"],
  placeholder: ["#705844", "#c4b1a2"],
  secondaryLabel: ["#654933", "#dec9b7"],
  iconMuted: ["#77502a", "#d4b898"],
  error: ["#ba1633", "#c52c49"],
  errorForeground: ["#981532", "#ff9bb0"],
  errorSurface: ["#ffebef", "#441827"],
  warning: ["#985601", "#f2b849"],
  warningForeground: ["#743e00", "#ffd083"],
  warningSurface: ["#fff0ce", "#402b15"],
  update: ["#485585", "#a9c7ff"],
  updateForeground: ["#323f75", "#c4d7ff"],
  updateSurface: ["#e5ecfb", "#252f48"],
  accentSurface: ["#f2dfbd", "#4b322d"],
  accentSurfaceForeground: ["#601714", "#ffdfac"],
  messageSurface: ["#f4e6ce", "#372a2a"],
  messageForeground: ["#381f14", "#fff2dc"],
  messageAction: ["#951f1b", "#f2be65"],
  messageActionForeground: ["#fff9ee", "#321413"],
  messageActionHover: ["#771218", "#ffda89"],
  codeBackground: ["#fffcf5", "#110f13"],
  codeForeground: ["#29201e", "#f1e8e0"],
  searchMatchBackground: ["#ffe098", "#735021"],
  searchMatchForeground: ["#21130a", "#fff7ea"],
  searchMatchActiveBackground: ["#8e1b1b", "#f6c96a"],
  searchMatchActiveForeground: ["#fff9ee", "#29110d"],
  sidebar: ["#39090c", "#28090e"],
  sidebarForeground: ["#fff8eb", "#fff6e6"],
  sidebarMutedForeground: ["#f2d7b8", "#eccfae"],
  sidebarControlSurface: ["#541319", "#45141a"],
  sidebarRowHover: ["#66171a", "#56171c"],
  sidebarRowActive: ["#931e1b", "#891d1f"],
  sidebarRowSelected: ["#66191d", "#5b171c"],
  sidebarBorder: ["#aa7437", "#80502b"],
  terminalBackground: ["#fffbf1", "#131115"],
  terminalForeground: ["#261b18", "#f3e8d9"],
  terminalCursor: ["#981c1a", "#ffce7e"],
  terminalSelection: ["#f1d8a8", "#5a3730"],
  terminalScrollbar: ["#a48a69", "#9b7f70"],
  terminalScrollbarHover: ["#785539", "#c7a987"],
} as const;
const colors = (index: 0 | 1) =>
  Object.fromEntries(Object.entries(palette).map(([key, values]) => [key, values[index]]));

// Reuse the paper cut and small patterned tiles, never whole-screen artwork.
const goat = read("art/goat.svg").replace("<svg ", '<svg x="38" y="32" width="144" height="144" ');
const gems = Array.from(
  { length: 24 },
  (_, i) =>
    '<path transform="rotate(' + i * 15 + ' 110 110)" d="M107.5 10 110 7.5 112.5 10 110 12.5Z"/>',
).join("");
const medal = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 220">
<defs>
 <linearGradient id="red" x1="0" y1="0" x2=".74" y2="1"><stop stop-color="#720f17"/><stop offset=".58" stop-color="#b32b20"/><stop offset="1" stop-color="#7c1417"/></linearGradient>
 <linearGradient id="foil" x1="0" y1=".1" x2=".9" y2="1"><stop stop-color="#c5973c"/><stop offset=".5" stop-color="#f3cf74"/><stop offset="1" stop-color="#ad792c"/></linearGradient>
</defs>
<circle cx="110" cy="110" r="107" fill="url(#red)" stroke="url(#foil)" stroke-width="2"/>
<g fill="none" stroke="url(#foil)">
 <circle cx="110" cy="110" r="104"/><circle cx="110" cy="110" r="100" stroke-dasharray="1.1 4.136"/>
 <circle cx="110" cy="110" r="96" stroke-width=".85"/>
</g>
<g fill="#f5d27b">${gems}</g>
<g stroke="#e6b354" fill="none" stroke-width=".9">
 <path d="M45 156h43m41 0h46M67 171h86M85 178h50m-32 6h14M28 64h28m-38 5h23m116 2h29m-18 5h23"/>
 <path d="m65 48 1.4 4.6 4.6 1.4-4.6 1.4L65 60l-1.4-4.6L59 54l4.6-1.4Z M154 43l1 4 4 1-4 1-1 4-1-4-4-1 4-1Z"/>
</g>${goat}</svg>`;
const rawArt: Record<string, string> = {
  medal,
  lantern: read("art/lantern.svg"),
  lattice: read("art/lattice.svg")
    .replace("currentColor", "#ffdc8e")
    .replace('stroke-width="1.4"', 'stroke-width="1.1" stroke-opacity=".048"'),
  ruyi: read("art/ruyi.svg").replace("currentColor", "#bf8e36"),
  clouds: read("art/clouds.svg"),
  plum: read("art/plum.svg"),
  fortune: read("art/fortune.svg"),
};
function vector(svg: string) {
  const v = svg
    .replace(/>\s+</g, "><")
    .replaceAll('"', "'")
    .replace(/><\/(path|circle|stop|rect)>/g, "/>");
  const safe = v.replace(/[%#<>\n]/g, (ch) => encodeURIComponent(ch));
  return 'url("data:image/svg+xml,' + safe + '")';
}
const assets = Object.entries(rawArt)
  .map(([k, v]) => "--gs-" + k + ":" + vector(v) + ";")
  .join("\n");
const font = readFileSync(join(dir, "art/display.woff2")).toString("base64");
const css =
  "/* " +
  read("art/OFL-Cormorant.txt") +
  " */\n" +
  '@font-face{font-family:"Spring Cormorant";font-weight:600;font-display:swap;src:url("data:font/woff2;base64,' +
  font +
  '") format("woff2")}\n' +
  ":root{" +
  assets +
  "}\n" +
  read("theme.css");
if (css.length > 100000) throw Error("T3 CSS length exceeds 100,000 characters");
const output =
  JSON.stringify(
    {
      version: 1,
      name: "Golden Spring",
      appearance: "light",
      colors: colors(0),
      variants: { dark: colors(1) },
      css,
    },
    null,
    2,
  ) + "\n";
const target = join(dir, "golden-spring.json");
writeFileSync(target + ".tmp", output);
renameSync(target + ".tmp", target);
console.log(
  "Golden Spring · " +
    Object.keys(palette).length +
    " roles × 2 · " +
    css.length +
    " CSS characters · " +
    Buffer.byteLength(output) +
    " bytes",
);
