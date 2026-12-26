// The game kept on the device (offline/worker.js), and how a new version takes
// over from it. The new one is fetched in the background. Just after opening,
// before anything was touched, it starts by itself; later the menu offers it,
// so a town being played never reloads on its own.

/** So long after opening, a reload still looks like opening. */
const OPENING_MS = 20_000;
/** A game left open on a Home Screen for days is never opened again: look for a new version when it is come back to. */
const LOOK_AGAIN_MS = 60 * 60 * 1000;

export class Updates {
  /** A new version is on the device and waits for a reload. */
  ready = false;
  /** Called when `ready` turns true. */
  onReady: (() => void) | null = null;
  /** Called before the reload: the game to keep. */
  beforeReload: (() => void) | null = null;
  private registration: ServiceWorkerRegistration | null = null;
  private asked = false;
  private untouched = true;
  private lookedAt = 0;

  /** Keep the game on this device, and watch for new versions. */
  start(): void {
    if (!('serviceWorker' in navigator)) return;
    const touched = () => (this.untouched = false);
    for (const kind of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(kind, touched, { capture: true, once: true, passive: true });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (this.asked) window.location.reload();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || Date.now() - this.lookedAt < LOOK_AGAIN_MS) return;
      this.lookedAt = Date.now();
      this.registration?.update().catch(() => {});
    });
    // The first time, the game itself comes first: all its files are fetched after it has loaded.
    if (navigator.serviceWorker.controller || document.readyState === 'complete') void this.register();
    else window.addEventListener('load', () => void this.register(), { once: true });
  }

  /** Reload into the new version. */
  apply(): void {
    const next = this.registration?.waiting;
    if (!next) return;
    this.asked = true;
    this.beforeReload?.();
    next.postMessage('update');
  }

  private async register(): Promise<void> {
    this.lookedAt = Date.now();
    try {
      const registration = await navigator.serviceWorker.register(new URL('sw.js', document.baseURI), { updateViaCache: 'none' });
      this.registration = registration;
      const follow = (next: ServiceWorker | null) => next?.addEventListener('statechange', () => next.state === 'installed' && this.offer());
      registration.addEventListener('updatefound', () => follow(registration.installing));
      follow(registration.installing);
      this.offer();
    } catch {
      // Private windows and blocked site data: the game plays on, with a connection.
    }
  }

  private offer(): void {
    // With no worker in charge yet, this is the first version, not a new one.
    if (!this.registration?.waiting || !navigator.serviceWorker.controller || this.ready) return;
    this.ready = true;
    if (this.untouched && performance.now() < OPENING_MS) this.apply();
    else this.onReady?.();
  }
}
