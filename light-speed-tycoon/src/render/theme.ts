// Visual theme: every color and size the renderer and UI chrome use, so the
// look can be tuned in one place. World sizes are in world pixels; one map cell
// is `cell` world pixels on a side. Colors are CSS hex strings, which three.js
// and CSS both accept.

import type { CppBand, ExposureBand, RivalId, StreetClass } from '../sim/types';

export interface RoofColors {
  roof: string;
  ridge: string;
}

export interface AwningColors {
  stripe: string;
  base: string;
}

export interface Theme {
  name: string;
  fonts: {
    /** Display face for numbers, titles and map labels. */
    display: string;
    /** Body face for UI text. */
    ui: string;
  };
  /** World pixels per map cell. */
  cell: number;
  board: {
    /** Page/canvas background around the board. */
    background: string;
    grass: string;
    /** Flat offset shadow under the board edge. */
    shadow: string;
    shadowOffset: number;
    /** Grass margin around the map, in cells. */
    margin: number;
    radius: number;
    /** The slab's sides: a grass lip over soil, `thickness` world px deep. */
    rim: string;
    soil: string;
    thickness: number;
  };
  lot: {
    lawn: string;
    /** Parking/plaza paving for shops and apartments. */
    plaza: string;
    parkingLine: string;
    radius: number;
    /** Gap between a lot and the curb. */
    curbGap: number;
    /** Gap between neighboring lots. */
    sideGap: number;
  };
  road: {
    fill: string;
    /** Thin curb outline that separates the road from grass. */
    edge: string;
    edgeWidth: number;
    centerLine: string;
    centerLineWidth: number;
    /** Zebra stripes at main-road crossings. */
    crossing: string;
    width: Record<StreetClass, number>;
    dash: number;
    gap: number;
    /** Dead-end bulb radius as a multiple of the road half-width. */
    culDeSac: number;
  };
  house: {
    /** Front path from door to curb. */
    path: string;
    passed: RoofColors;
    /**
     * Homes that chose another company. `roof`: in the map view of who chose
     * whom. `hint`: on the ordinary map, on homes you do not reach yet
     * (cable has none: grey is what they all start as). Checked with the
     * subscriber coral for color blindness, all pairs; cable is grey on
     * purpose. themeCss publishes the roofs as --rival-cable and so on.
     */
    rivals: Record<RivalId, { roof: RoofColors; hint: RoofColors | null }>;
  };
  /** Where fiber enters a building. */
  demarc: {
    /** Box edge length (world px). */
    size: number;
    /** Ring around the drop point of buildings a planned route would serve. */
    emphasis: string;
  };
  tree: {
    minRadius: number;
    maxRadius: number;
    /** Chance a free cell gets trees. */
    density: number;
  };
  cabinet: {
    body: string;
    border: string;
    light: string;
    glow: string;
    /** Splitter-count badge. */
    badge: string;
    badgeText: string;
    /** Ring around a cabinet that is turning signups away (no free splitter port). */
    full: string;
  };
  cable: {
    underground: { tube: string; highlight: string; width: number };
    aerial: { tube: string; highlight: string; width: number };
    permitting: { alpha: number; width: number; dash: number; gap: number };
    /** Cable going up or in, and the crews putting it there. */
    constructing: { tube: string };
    /** A span out of service (storm or dig-in damage): red dashes (`burst`) along its street under a pulsing red symbol. */
    cut: {
      burst: string;
      dash: number;
      gap: number;
      /** One pulse of the symbol, ms. */
      pulseMs: number;
    };
    /** An aerial span being rebuilt underground: the planned bore drawn dashed beside it in the underground color. */
    rebuild: { alpha: number; width: number; dash: number; gap: number; offset: number };
    /** Live cable that reaches the CO but no cabinet's reach (it lights nothing). */
    dim: { color: string };
  };
  /**
   * Map symbols (render/pins): the color of each kind, the ring of work in
   * progress over its pale track, and the greys and red of waiting and down.
   */
  pin: {
    hue: { air: string; ground: string; cabinet: string; co: string };
    paper: string;
    ink: string;
    permit: string;
    build: string;
    buildTrack: string;
    down: string;
  };
  /** Rocky ground under a street: a subtle stipple, emphasized while planning underground runs. */
  rock: { stipple: string; strong: string };
  /**
   * A recent storm's area: a translucent cloud disc with a rim, and a cloud
   * badge with a lightning bolt at its center. Alphas are for a storm that
   * hit today; older ones fade out over STORM_SHOW_DAYS.
   */
  storm: { cloud: string; alpha: number; rim: string; rimAlpha: number; badge: string; bolt: string };
  /** Cabinet tool shading: placement preview and existing cabinets' coverage. */
  coverage: {
    /** In-reach streets of a planned cabinet (once cabled), strongest near it. */
    reach: string;
    reachAlphaNear: number;
    reachAlphaFar: number;
    /** Streets a planned cabinet would light on today's cable: a solid band and a glowing centre line. */
    litToday: string;
    litTodayAlpha: number;
    litGlow: string;
    /** Streets another cabinet already serves: a muted hatch. */
    elsewhere: string;
    /** Existing cabinets' lit streets, one tint per cabinet (cycled). */
    tints: string[];
    tintAlpha: number;
    /** Faint dashed outline of every existing cabinet's street reach. */
    outlineAlpha: number;
  };
  /** The $/ft cost overlay (band colors come from `cpp`). */
  costOverlay: { none: string; alpha: number; width: number };
  /**
   * Round 4b: the storm-exposure overlay: every street colored by its
   * exposure band (weather.exposureBand), light to dark as storms get
   * likelier there, so it reads in grayscale too. themeCss publishes the
   * band colors as --exposure-sheltered / --exposure-moderate /
   * --exposure-exposed (the legend, quote cards and the span panel).
   */
  exposureOverlay: { alpha: number; width: number; band: Record<ExposureBand, string> };
  overlay: {
    snapRing: string;
    snapFill: string;
    remove: string;
    blocked: string;
  };
  /**
   * Cost-per-passing band colors (quote card, cabinet preview, $/ft overlay,
   * report panel). Shared by map and DOM; themeCss publishes them as
   * --cpp-green / --cpp-amber / --cpp-red.
   */
  cpp: Record<CppBand, string>;
  ui: {
    page: string;
    card: string;
    cardBorder: string;
    shadow: string;
    shadowOffset: number;
    text: string;
    textSecondary: string;
    /** Brand coral for small decorations. */
    accent: string;
    /**
     * Active button fill. A shade deeper than accent so white label text keeps
     * a 4.5:1 contrast ratio.
     */
    active: string;
    activeShadow: string;
    activeText: string;
    chip: string;
    hover: string;
    danger: string;
    dangerBg: string;
    success: string;
    successBg: string;
    focus: string;
    radius: number;
    pillRadius: number;
    /** Minimum touch target. */
    touch: number;
    fontSize: number;
    numberSize: number;
    /**
     * The logo's own navy, top to bottom: the strip behind the logo banner
     * (start screen, menu), so the image's edges blend into it. The stops are
     * sampled from the banner's edges by scripts/logo-assets.py (which eases
     * the image's sides into exactly this gradient); regenerate both together.
     */
    logoBackdrop: string;
  };
}

export const toyTown: Theme = {
  name: 'Toy Town',
  fonts: {
    display: 'Fredoka',
    ui: 'Nunito',
  },
  cell: 40,
  board: {
    background: '#F4F8EC',
    grass: '#CDE8B5',
    shadow: '#D3E0C3',
    shadowOffset: 14,
    margin: 1.5,
    radius: 36,
    rim: '#B4D696',
    soil: '#C99F72',
    thickness: 34,
  },
  lot: {
    lawn: '#E3F1D2',
    plaza: '#EDE7D8',
    parkingLine: '#FFFFFF',
    radius: 6,
    curbGap: 3,
    sideGap: 1.5,
  },
  road: {
    fill: '#F6F0E2',
    edge: '#E2D6BA',
    edgeWidth: 1.5,
    centerLine: '#E6D9BC',
    centerLineWidth: 1.2,
    crossing: '#FFFFFF',
    width: { arterial: 22, collector: 17, local: 13 },
    dash: 7,
    gap: 6,
    culDeSac: 1.7,
  },
  house: {
    path: '#F6F0E2',
    passed: { roof: '#F6B93B', ridge: '#DD9C1E' },
    rivals: {
      cable: { roof: { roof: '#5B6475', ridge: '#464E5C' }, hint: null },
      wireless: { roof: { roof: '#46A6EE', ridge: '#2F86C9' }, hint: { roof: '#93BCD6', ridge: '#7EA6BF' } },
      satellite: { roof: { roof: '#7B2FA0', ridge: '#5F2380' }, hint: { roof: '#AE90B8', ridge: '#977AA1' } },
    },
  },
  demarc: {
    size: 6,
    emphasis: '#E8553A',
  },
  tree: {
    minRadius: 6,
    maxRadius: 10.5,
    density: 0.55,
  },
  cabinet: {
    body: '#0E7A6D',
    border: '#FFFFFF',
    light: '#7CF0DF',
    glow: '#7CF0DF',
    badge: '#23303A',
    badgeText: '#FFFFFF',
    full: '#E11D48',
  },
  cable: {
    underground: { tube: '#0E7A6D', highlight: '#5FCDBF', width: 8 },
    aerial: { tube: '#8B6CFF', highlight: '#C2B3FF', width: 5 },
    permitting: { alpha: 0.55, width: 4, dash: 6, gap: 5 },
    constructing: { tube: '#F59E0B' },
    cut: { burst: '#E11D48', dash: 6, gap: 4, pulseMs: 1400 },
    rebuild: { alpha: 0.75, width: 3, dash: 5, gap: 4, offset: 7 },
    dim: { color: '#B7B3C4' },
  },
  pin: {
    hue: { air: '#7A5AF5', ground: '#0E7A6D', cabinet: '#0E7A6D', co: '#0E7A6D' },
    paper: '#FFFFFF',
    ink: '#23303A',
    permit: '#6B7882',
    build: '#F08C00',
    buildTrack: '#FFE3A6',
    down: '#D3173F',
  },
  rock: { stipple: '#DDD1BB', strong: '#8D7B61' },
  storm: {
    cloud: '#5B6B8C',
    alpha: 0.22,
    rim: '#5B6B8C',
    rimAlpha: 0.45,
    badge: '#3D4A63',
    bolt: '#FACC15',
  },
  coverage: {
    // Toy Town teal (the CO and cabinet family), deep enough to read over the
    // cream roads and the pale lawns at the far band's alpha.
    reach: '#119384',
    reachAlphaNear: 0.62,
    reachAlphaFar: 0.22,
    litToday: '#0A5C52',
    litTodayAlpha: 0.78,
    litGlow: '#7CF0DF',
    elsewhere: '#8C99A8',
    tints: ['#0EA5A0', '#A855F7', '#F59E0B', '#EC4899', '#65A30D', '#F97316'],
    tintAlpha: 0.42,
    outlineAlpha: 0.38,
  },
  costOverlay: { none: '#C9C2B4', alpha: 1, width: 8 },
  // Clear sky to storm cloud: a pale blue, a mid blue and a deep storm indigo.
  exposureOverlay: { alpha: 1, width: 8, band: { sheltered: '#7FB8DE', moderate: '#4F78B8', exposed: '#3F1D73' } },
  overlay: {
    snapRing: '#E8553A',
    snapFill: '#FFFFFF',
    remove: '#E11D48',
    blocked: '#E11D48',
  },
  cpp: { green: '#16A34A', amber: '#D97706', red: '#DC2626' },
  ui: {
    page: '#F4F8EC',
    card: '#FFFFFF',
    cardBorder: '#E4ECD9',
    shadow: '#D3E0C3',
    shadowOffset: 3,
    text: '#23303A',
    textSecondary: '#5A6670',
    accent: '#E8553A',
    active: '#D0472C',
    activeShadow: '#A9361F',
    activeText: '#FFFFFF',
    chip: '#F1F6E8',
    hover: '#EAF2DE',
    danger: '#BE123C',
    dangerBg: '#FFE4E8',
    success: '#0E7A6D',
    successBg: '#DDF6F1',
    focus: '#0E7A6D',
    radius: 16,
    pillRadius: 999,
    touch: 44,
    fontSize: 15,
    numberSize: 17,
    logoBackdrop: 'linear-gradient(#000a1b 0%, #000918 50%, #000817 80%, #000513 90%, #000310 100%)',
  },
};
