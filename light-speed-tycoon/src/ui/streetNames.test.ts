import { describe, expect, it } from 'vitest';
import { Camera } from '../render/camera';
import { townBounds } from '../render/cityLayer';
import { toyTown } from '../render/theme';
import { generateCity } from '../sim/citygen';
import { placeNames } from './streetNames';

const city = generateCity(42);

function camera(scale: number, turn = 0): Camera {
  const cam = new Camera();
  const town = townBounds(city, toyTown);
  cam.setViewport(1280, 720);
  cam.setBounds(town);
  cam.fit({ top: 0, right: 0, bottom: 0, left: 0 }, town);
  cam.zoomAt(640, 360, scale / cam.scale);
  cam.turnBy(turn);
  return cam;
}

describe('placeNames', () => {
  it('writes nothing over the whole town, and each name once up close', () => {
    expect(placeNames(city, camera(0.5), toyTown.cell)).toEqual([]);
    const names = placeNames(city, camera(1.8), toyTown.cell);
    expect(names.length).toBeGreaterThan(3);
    expect(new Set(names.map((n) => n.name)).size).toBe(names.length);
    const real = new Set(city.segments.map((s) => s.name));
    for (const n of names) expect(real.has(n.name)).toBe(true);
  });

  it('never writes upside down, however the map is turned', () => {
    for (let turn = 0; turn < Math.PI * 2; turn += 0.4) {
      for (const n of placeNames(city, camera(1.8, turn), toyTown.cell)) expect(Math.abs(n.angle)).toBeLessThanOrEqual(Math.PI / 2);
    }
  });

  it('keeps names off points where a building stands in front', () => {
    const cam = camera(1.8);
    const right = (x: number) => x > 640;
    for (const n of placeNames(city, cam, toyTown.cell, right)) expect(n.x).toBeLessThanOrEqual(640);
  });
});
