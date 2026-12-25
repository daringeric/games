// The map's window onto the graphics card: a three.js renderer on its canvas,
// the stage Scene builds on, and the lens Camera describes. It also eases off
// (fewer pixels, then no shadows) on a device that can't keep up.

import * as THREE from 'three';
import type { Camera } from './camera';
import type { Theme } from './theme';

/** Frames slower than this while the map moves mean the device is struggling. */
const SLOW_FRAME_MS = 42;
const SLOW_FRAMES = 24;

/** 0: everything. 1: fewer pixels. 2: no shadows either. */
export type Quality = 0 | 1 | 2;

/** Whether this browser can draw the map at all. */
export class NoWebGLError extends Error {
  constructor() {
    super('This browser can’t draw 3D graphics (WebGL is off or missing).');
  }
}

export class MapView {
  readonly stage = new THREE.Scene();
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly lens = new THREE.PerspectiveCamera();
  private size = { w: 0, h: 0, ratio: 0 };
  private quality: Quality = 0;
  private lastFrame = -Infinity;
  private slow = 0;

  /** `fixed` holds the quality at one step whatever the device (the ?gfx= debug switch). */
  constructor(theme: Theme, label: string, private readonly fixed: Quality | null = null) {
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      throw new NoWebGLError();
    }
    this.canvas = this.renderer.domElement;
    this.canvas.setAttribute('aria-label', label);
    this.stage.background = new THREE.Color(theme.board.background);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.setQuality(fixed ?? (isSoftware(this.renderer) ? 2 : 0));
  }

  /** Called when the graphics context was lost and has come back: everything must be drawn again. */
  onRestored(fn: () => void): void {
    this.canvas.addEventListener('webglcontextrestored', fn);
  }

  get currentQuality(): Quality {
    return this.quality;
  }

  private setQuality(quality: Quality): void {
    this.quality = quality;
    this.size.w = 0;
    if (quality === 2) this.renderer.shadowMap.enabled = false;
  }

  /**
   * One picture of the stage as `camera` sees it, in that camera's own size.
   * The canvas on the page is borrowed for it: draw the map again before the
   * browser shows the next frame.
   */
  photo(camera: Camera, shadows: boolean): HTMLCanvasElement {
    this.size.w = 0;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(camera.viewW, camera.viewH, false);
    this.draw(camera, shadows);
    const copy = document.createElement('canvas');
    copy.width = camera.viewW;
    copy.height = camera.viewH;
    // Straight away: what was drawn is gone once the browser shows a frame.
    copy.getContext('2d')?.drawImage(this.canvas, 0, 0);
    return copy;
  }

  /** Draw the stage as the camera sees it, `shadows` first when they changed. */
  render(camera: Camera, shadows: boolean, now: number): void {
    const ratio = Math.min(this.quality === 0 ? 2 : 1, window.devicePixelRatio || 1);
    const { viewW: w, viewH: h } = camera;
    if (w !== this.size.w || h !== this.size.h || ratio !== this.size.ratio) {
      this.size = { w, h, ratio };
      this.renderer.setPixelRatio(ratio);
      this.renderer.setSize(w, h);
    }
    this.draw(camera, shadows);
    this.watchPace(now);
  }

  private draw(camera: Camera, shadows: boolean): void {
    const pose = camera.pose();
    const { lens } = this;
    lens.fov = pose.fov;
    lens.aspect = camera.viewW / camera.viewH;
    lens.near = pose.near;
    lens.far = pose.far;
    lens.updateProjectionMatrix();
    lens.position.set(...pose.position);
    lens.lookAt(...pose.target);
    if (shadows) this.renderer.shadowMap.needsUpdate = true;
    this.renderer.render(this.stage, lens);
  }

  /** Ease off after a run of slow frames. Only back-to-back frames count: an idle map draws none. */
  private watchPace(now: number): void {
    const gap = now - this.lastFrame;
    this.lastFrame = now;
    if (gap > 250 || this.quality === 2 || this.fixed !== null) return;
    this.slow = gap > SLOW_FRAME_MS ? this.slow + 1 : Math.max(0, this.slow - 2);
    if (this.slow < SLOW_FRAMES) return;
    this.slow = 0;
    this.setQuality(this.quality === 0 ? 1 : 2);
  }
}

/** Drawn by the processor, not a graphics card (a virtual machine, or a blocked driver). */
function isSoftware(renderer: THREE.WebGLRenderer): boolean {
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  return /swiftshader|llvmpipe|software|basic render/i.test(name);
}
