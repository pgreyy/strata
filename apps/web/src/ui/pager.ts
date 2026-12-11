// Pager: icon-only previous and next with a small "21 to 35 of 35" label between them. Server-rendered as real links
// (?page=N), so it works without scripts; app.js pages in place when it runs. At the ends a button stays focusable
// and says it is disabled.
import { PAGER } from "./copy.ts";
import { esc, icon } from "./format.ts";

export const pageCount = (total: number, size: number) => Math.max(1, Math.ceil(total / size));
export const clampPage = (page: number, total: number, size: number) => Math.min(Math.max(1, Math.floor(page) || 1), pageCount(total, size));

export function rangeText(page: number, total: number, size: number) {
  const from = total ? (page - 1) * size + 1 : 0, to = Math.min(total, page * size);
  return PAGER.range.replace("{from}", String(from)).replace("{to}", String(to)).replace("{total}", String(total));
}

/** `target` is the id of the element whose `tbody > tr` (or direct children) are paged. */
export function Pager(o: { target: string; page: number; size: number; total: number; href: (p: number) => string }) {
  const n = pageCount(o.total, o.size), page = clampPage(o.page, o.total, o.size);
  const btn = (to: number, label: string, fa: string, off: boolean, rel: string) => off
    ? `<a class="pager-btn" role="link" tabindex="0" aria-disabled="true" aria-label="${esc(label)}" data-pager-go="${rel}">${icon(fa)}</a>`
    : `<a class="pager-btn" href="${esc(o.href(to))}" aria-label="${esc(label)}" data-pager-go="${rel}">${icon(fa)}</a>`;
  return `<nav class="pager" aria-label="${esc(PAGER.nav)}" data-pager="${esc(o.target)}" data-page="${page}" data-size="${o.size}" data-total="${o.total}"${n < 2 ? " hidden" : ""}>
${btn(page - 1, PAGER.prev, "fa-chevron-left", page <= 1, "prev")}<span class="pager-label num" aria-live="polite">${esc(rangeText(page, o.total, o.size))}</span>${btn(page + 1, PAGER.next, "fa-chevron-right", page >= n, "next")}
</nav>`;
}
