// Runtime checks for Solana Actions payloads (spec @solana/actions-spec 2.4) plus Strata's copy rules.
import { CTA_VERBS } from "./squads.ts";

const LINK_TYPES = ["transaction", "message", "post", "external-link"];
const PARAM_TYPES = ["text", "email", "url", "number", "date", "datetime-local", "textarea", "select", "radio", "checkbox"];

export function checkLabel(label: unknown, where: string): string[] {
  if (typeof label !== "string" || !label.trim()) return [`${where}: label missing`];
  const words = label.trim().split(/\s+/);
  const errs: string[] = [];
  if (words.length > 5) errs.push(`${where}: label "${label}" has ${words.length} words (max 5)`);
  if (!CTA_VERBS.includes(words[0])) errs.push(`${where}: label "${label}" does not start with a verb from ${CTA_VERBS.join("/")}`);
  if (/[—–]/.test(label)) errs.push(`${where}: label contains a dash character`);
  return errs;
}

function checkHref(href: unknown, where: string): string[] {
  if (typeof href !== "string" || !href) return [`${where}: href missing`];
  if (!href.startsWith("/") && !/^https?:\/\//.test(href)) return [`${where}: href must be relative or absolute URL`];
  return [];
}

export function validateAction(a: any, where = "action", requireType = false): string[] {
  const errs: string[] = [];
  if (requireType || a?.type !== undefined) if (!["action", "completed"].includes(a?.type)) errs.push(`${where}: type must be action or completed`);
  for (const k of ["icon", "title", "description", "label"]) if (typeof a?.[k] !== "string" || !a[k]) errs.push(`${where}: ${k} missing`);
  if (typeof a?.icon === "string" && !/^https?:\/\//.test(a.icon)) errs.push(`${where}: icon must be an absolute URL`);
  for (const k of ["title", "description"]) if (/[—–]/.test(a?.[k] ?? "")) errs.push(`${where}: ${k} contains a dash character`);
  if (a?.disabled !== undefined && typeof a.disabled !== "boolean") errs.push(`${where}: disabled must be boolean`);
  errs.push(...checkLabel(a?.label, `${where}.label`));
  const acts = a?.links?.actions;
  if (a?.links !== undefined && !Array.isArray(acts)) errs.push(`${where}: links.actions must be an array`);
  for (const [i, l] of (acts ?? []).entries()) {
    const w = `${where}.links.actions[${i}]`;
    if (!LINK_TYPES.includes(l?.type)) errs.push(`${w}: bad type ${l?.type}`);
    errs.push(...checkHref(l?.href, w), ...checkLabel(l?.label, w));
    const names = new Set<string>();
    for (const [j, p] of (l?.parameters ?? []).entries()) {
      const pw = `${w}.parameters[${j}]`;
      if (typeof p?.name !== "string" || !p.name) errs.push(`${pw}: name missing`);
      if (names.has(p?.name)) errs.push(`${pw}: duplicate name`);
      names.add(p?.name);
      if (p?.type !== undefined && !PARAM_TYPES.includes(p.type)) errs.push(`${pw}: bad type ${p.type}`);
      if (["select", "radio", "checkbox"].includes(p?.type) && (!Array.isArray(p.options) || p.options.length === 0)) errs.push(`${pw}: options required`);
      if (!l.href.includes(`{${p.name}}`)) errs.push(`${pw}: href has no {${p.name}} placeholder`);
    }
    for (const ph of String(l?.href ?? "").match(/\{(\w+)\}/g) ?? []) if (!names.has(ph.slice(1, -1))) errs.push(`${w}: placeholder ${ph} has no parameter`);
  }
  return errs;
}

export function validateActionsJson(j: any): string[] {
  if (!Array.isArray(j?.rules) || j.rules.length === 0) return ["actions.json: rules missing"];
  return j.rules.flatMap((r: any, i: number) => (typeof r?.pathPattern === "string" && typeof r?.apiPath === "string" ? [] : [`actions.json rules[${i}]: pathPattern and apiPath required`]));
}

export function validatePostResponse(p: any): string[] {
  const errs: string[] = [];
  if (p?.type !== undefined && p.type !== "transaction") errs.push("post: type must be transaction");
  if (typeof p?.transaction !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(p.transaction)) errs.push("post: transaction must be base64");
  if (p?.message !== undefined && typeof p.message !== "string") errs.push("post: message must be a string");
  const next = p?.links?.next;
  if (next) {
    if (next.type === "post") errs.push(...checkHref(next.href, "post.links.next"));
    else if (next.type === "inline") errs.push(...validateAction(next.action, "post.links.next.action", true));
    else errs.push("post.links.next: type must be post or inline");
  }
  return errs;
}
