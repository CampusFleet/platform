#!/usr/bin/env node
/**
 * Website icons from the CampusFleet mark (same geometry as campusfleet-mobile/scripts/gen-icons.mjs):
 * "large" weight (Option 1) for install icons, "small" weight (Option 2: wider pin, bigger bus) for favicons.
 *   npm i --no-save @resvg/resvg-js@2 && node tools/gen-brand.mjs
 */
import { Resvg } from "@resvg/resvg-js";
import { writeFileSync } from "node:fs";

const MARKS = { large: { r: 300, k: 1.45, bus: 1.4 }, small: { r: 330, k: 1.32, bus: 1.55 } };
const CY = 470;
const pinPath = ({ r, k }) => {
  const tip = CY + k * r;
  return `M ${512 - r} ${CY} A ${r} ${r} 0 0 1 ${512 + r} ${CY} C ${512 + r} ${CY + 0.62 * r} ${512 + 0.42 * r} ${tip - 0.3 * r} 512 ${tip} C ${512 - 0.42 * r} ${tip - 0.3 * r} ${512 - r} ${CY + 0.62 * r} ${512 - r} ${CY} Z`;
};
const centreY = ({ r, k }) => (CY - r + CY + k * r) / 2;
const BUS = (ink) =>
  `<rect x="382" y="300" width="260" height="250" rx="52" fill="${ink}"/><rect x="414" y="334" width="196" height="96" rx="22" fill="#fff"/>` +
  `<rect x="452" y="312" width="120" height="12" rx="6" fill="#fbbf24"/><circle cx="432" cy="496" r="20" fill="#fbbf24"/><circle cx="592" cy="496" r="20" fill="#fbbf24"/>` +
  `<rect x="404" y="540" width="52" height="46" rx="14" fill="${ink}"/><rect x="568" y="540" width="52" height="46" rx="14" fill="${ink}"/>`;
const mark = (m) => `<path d="${pinPath(m)}" fill="#fff"/><g transform="translate(512 ${CY}) scale(${m.bus}) translate(-512 -443)">${BUS("#6d28d9")}</g>`;
const placed = (m, s) => `<g transform="translate(512 512) scale(${s}) translate(-512 -${centreY(m)})">${mark(m)}</g>`;
const grad = `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b5cf6"/><stop offset="1" stop-color="#5b21b6"/></linearGradient></defs>`;
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${grad}${body}</svg>`;
const png = (s, size) => new Resvg(s, { fitTo: { mode: "width", value: size } }).render().asPng();

const L = MARKS.large, S = MARKS.small;
const rounded = svg(`<rect width="1024" height="1024" rx="230" fill="url(#bg)"/>${placed(L, 0.82)}`);
const small = svg(`<rect width="1024" height="1024" rx="230" fill="url(#bg)"/>${placed(S, 0.86)}`);
const square = svg(`<rect width="1024" height="1024" fill="url(#bg)"/>${placed(L, 0.82)}`); // iOS adds its own corners
const maskable = svg(`<rect width="1024" height="1024" fill="url(#bg)"/>${placed(L, 0.6)}`); // inside the 80% safe zone

writeFileSync("public/icon.svg", rounded);
writeFileSync("public/favicon.svg", small);
writeFileSync("public/favicon-32.png", png(small, 32));
writeFileSync("public/icon-192.png", png(rounded, 192));
writeFileSync("public/icon-512.png", png(rounded, 512));
writeFileSync("public/icon-maskable-512.png", png(maskable, 512));
writeFileSync("public/apple-touch-icon.png", png(square, 180));
console.log("website icons written");
