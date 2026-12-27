// Putting the game on the device: the browser's own install window where there
// is one (Chrome, Edge, Samsung), else the steps for Safari, which has none.
//
// An installed Safari app keeps its own saves and starts without a town, so
// the steps offer to bring this one along.

import './install.css';
import { openSheet } from './confirm';
import type { Sheet } from './confirm';
import { el, icon } from './dom';
import { ICONS } from './icons';

/** Chrome's offer to install, kept for the menu instead of the banner it would show. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

/** How the game gets on this device: the browser's window, Safari's steps on a phone or tablet or on a Mac, or not at all. */
export type InstallWay = 'prompt' | 'homeScreen' | 'dock' | null;

export function installWay(on: { installed: boolean; offered: boolean; userAgent: string; touchPoints: number }): InstallWay {
  if (on.installed) return null;
  if (on.offered) return 'prompt';
  // An iPad says it is a Mac, but a Mac has no touch screen.
  if (/iPhone|iPad|iPod/.test(on.userAgent) || (/Macintosh/.test(on.userAgent) && on.touchPoints > 1)) return 'homeScreen';
  if (/Macintosh.*Version\/(1[7-9]|[2-9]\d)[\d.]* Safari\//.test(on.userAgent)) return 'dock';
  return null;
}

/** Opened from its own icon, not in a browser tab. */
export function installed(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** The steps, each with its picture. */
export function installSteps(way: 'homeScreen' | 'dock'): { icon: string; text: string; more?: string }[] {
  return way === 'dock'
    ? [
        { icon: ICONS.menu, text: 'Open the File menu', more: 'At the top of the screen' },
        { icon: ICONS.addHome, text: 'Choose Add to Dock' },
      ]
    : [
        { icon: ICONS.share, text: 'Tap Share', more: 'In Safari it may be behind the three dots' },
        { icon: ICONS.addHome, text: 'Choose Add to Home Screen' },
        { icon: ICONS.check, text: 'Tap Add' },
      ];
}

export class Install {
  /** Called when the way to install changes: the menu shows or hides its item. */
  onChange: (() => void) | null = null;
  /** Called once it is on the device. */
  onInstalled: (() => void) | null = null;
  private offer: InstallPromptEvent | null = null;
  private sheet: Sheet | null = null;

  /** Listen from the start: the browser makes its offer once, soon after loading. */
  start(): void {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.offer = e as InstallPromptEvent;
      this.onChange?.();
    });
    window.addEventListener('appinstalled', () => {
      this.offer = null;
      this.onChange?.();
      this.onInstalled?.();
    });
    // An installed game is here to stay: ask the browser not to clear its saves when space runs low.
    if (installed()) navigator.storage?.persist?.().catch(() => {});
  }

  get way(): InstallWay {
    return installWay({ installed: installed(), offered: this.offer !== null, userAgent: navigator.userAgent, touchPoints: navigator.maxTouchPoints });
  }

  close(): void {
    this.sheet?.close();
  }

  /** The browser's window, or the steps. `exportTown` downloads the game in play. */
  open(exportTown: () => void): void {
    const { way } = this;
    if (way === 'prompt') {
      // It can only be asked once; the browser offers again after a no.
      const offer = this.offer;
      this.offer = null;
      this.onChange?.();
      offer?.prompt().catch(() => {});
      return;
    }
    if (way === null || this.sheet?.isOpen) return;
    const sheet = openSheet({
      title: 'Install the game',
      subtitle: 'Full screen, with its own icon. Plays without a connection.',
      className: 'install',
      onClose: () => {
        if (this.sheet === sheet) this.sheet = null;
      },
    });
    this.sheet = sheet;
    sheet.body.append(
      el('ol', { class: 'install-steps' }, installSteps(way).map((step) =>
        el('li', {}, [icon(step.icon), el('div', {}, [el('b', { text: step.text }), step.more ? el('small', { text: step.more }) : null])]),
      )),
      el('div', { class: 'install-town' }, [
        el('div', {}, [el('b', { text: 'Bring your town' }), el('small', { text: `The installed game keeps its own saves, so it starts without this town. Export it here, then ${way === 'dock' ? 'click' : 'tap'} Import a town there.` })]),
        el('button', { class: 'btn', text: 'Export', attrs: { type: 'button' }, on: { click: exportTown } }),
      ]),
    );
  }
}
