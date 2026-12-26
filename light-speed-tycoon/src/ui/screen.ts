// How big the page is, in CSS pixels, the way the stylesheets see it.
//
// Not window.innerWidth and innerHeight: a game opened from the Home Screen of
// an unfolded iPhone Duo is told how wide the folded screen is (466) and is
// never told better, while its page is laid out 951 across. So the element
// that fills the page is measured instead (main.ts, whenever it changes).

let size: { width: number; height: number } | null = null;

/** Measure the element that fills the page; true when it has another size than last time. */
export function measureScreen(page: { getBoundingClientRect(): { width: number; height: number } }): boolean {
  const box = page.getBoundingClientRect();
  const width = Math.round(box.width);
  const height = Math.round(box.height);
  if (width === 0 || height === 0 || (size?.width === width && size.height === height)) return false;
  size = { width, height };
  return true;
}

export const screenW = (): number => size?.width ?? window.innerWidth;
export const screenH = (): number => size?.height ?? window.innerHeight;
