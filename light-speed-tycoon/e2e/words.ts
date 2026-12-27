// Word budgets: how many words a panel really shows. The game says things
// with pictures, so the specs cap the words on a first view. Hidden text for
// screen readers, tooltips, closed disclosures and the "Paused" tag every
// window carries do not count; numbers and
// what is typed in a field do.

import type { Locator } from '@playwright/test';

/** The words visible in `root`, in order. */
export function visibleWords(root: Locator): Promise<string[]> {
  return root.evaluate((node) => {
    const words = (text: string) => text.split(/\s+/).filter((w) => /[\p{L}\d]/u.test(w));
    const out: string[] = [];
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const parent = n.parentElement!;
      if (parent.closest('.visually-hidden, .paused-tag, option, style, title') || !parent.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const box = parent.getBoundingClientRect();
      if (box.width < 3 || box.height < 3 || [...range.getClientRects()].every((r) => r.width < 2 || r.height < 2)) continue;
      out.push(...words(n.textContent ?? ''));
    }
    for (const field of node.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input:not([type=radio]):not([type=checkbox]):not([type=file]), select')) {
      if (!field.closest('.visually-hidden') && field.checkVisibility()) out.push(...words(field.value));
    }
    return out;
  });
}
