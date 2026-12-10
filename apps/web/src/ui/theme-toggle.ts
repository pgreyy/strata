// Theme toggle: one 40px icon button. The inline head script in Layout sets data-theme before first paint; app.js flips
// it, stores the choice and keeps aria-label and theme-color in step. Both icons are rendered; CSS shows the right one.
import { icon } from "./format.ts";

/** Runs in <head> before first paint: stored choice, else the system preference. */
export const THEME_BOOT = `(function(){var d=document.documentElement,t;try{t=localStorage.getItem("strata-theme")}catch(e){}if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";d.setAttribute("data-theme",t);d.classList.add("js");var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",t==="dark"?"#0B0E11":"#F3F5F7")})()`;

export function ThemeToggle() {
  return `<button type="button" class="icon-btn theme-toggle" id="theme-btn" aria-label="Switch theme">${icon("fa-moon")}${icon("fa-sun")}</button>`;
}
