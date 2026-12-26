// Inline SVG icons (24x24, drawn with currentColor so buttons can recolor them).

const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICONS = {
  inspect: svg('<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>'),
  aerial: svg(
    '<path d="M6 21V5M18 21V5"/><path d="M3.5 7h5M15.5 7h5"/><path d="M6 9c4 4 8 4 12 0" stroke-width="2.6"/>',
  ),
  underground: svg('<path d="M3 8h18" stroke-dasharray="2 3"/><path d="M4.5 15.5h15" stroke-width="4.6"/>'),
  cabinet: svg('<rect x="5" y="5" width="14" height="14" rx="3.5"/><circle cx="12" cy="12" r="2.4" fill="currentColor"/>'),
  remove: svg('<circle cx="6.5" cy="7" r="2.6"/><circle cx="6.5" cy="17" r="2.6"/><path d="M8.6 8.6L20 18M8.6 15.4L20 6"/>'),
  addHome: svg('<rect x="4" y="4" width="16" height="16" rx="4.5"/><path d="M12 8.5v7M8.5 12h7"/>'),
  share: svg('<path d="M12 15V4M8 7.5L12 3.5l4 4"/><path d="M7 11H5.5v9h13v-9H17"/>'),
  pause: svg('<path d="M9 6v12M15 6v12" stroke-width="3"/>'),
  menu: svg('<path d="M5 7h14M5 12h14M5 17h14"/>'),
  home: svg('<path d="M4 11l8-6 8 6"/><path d="M6.5 10v9h11v-9"/>'),
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
  undo: svg('<path d="M8 5L4 9l4 4"/><path d="M4.5 9H14a5.5 5.5 0 010 11H9"/>'),
  bulb: svg('<path d="M9 17.5h6M10 21h4"/><path d="M9 17.5c0-2.4-3-3.700-3-7.500a6 6 0 0112 0c0 3.800-3 5.100-3 7.500"/>'),
  pin: svg('<path d="M12 21S5.500 14.500 5.500 10a6.500 6.500 0 0113 0c0 4.500-6.500 11-6.500 11z"/><circle cx="12" cy="10" r="2.200"/>'),
  plan: svg('<path d="M4 20l1.200-4.800L16 4.400a2 2 0 012.800 0l.8.8a2 2 0 010 2.800L8.800 18.800z"/><path d="M14 6.500l3.500 3.500"/>'),
  crew: svg('<path d="M12 4l7 15H5z"/><path d="M8.6 13h6.8"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  minus: svg('<path d="M5 12h14"/>'),
  turnLeft: svg('<path d="M6 9.5A7.5 7.5 0 1 1 5 14"/><path d="M5.2 4.5L6 9.7l5-.9"/>'),
  turnRight: svg('<path d="M18 9.5A7.5 7.5 0 1 0 19 14"/><path d="M18.8 4.5L18 9.7l-5-.9"/>'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  spark: svg('<path d="M12 3v5M12 16v5M3 12h5M16 12h5"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/>'),
  // Round 2: shared by the map tools (layers, chip) and the economy panels (users, coins, tag, trophy, warning).
  layers: svg('<path d="M12 4l8 4-8 4-8-4z"/><path d="M4 12l8 4 8-4"/><path d="M4 16l8 4 8-4"/>'),
  chip: svg('<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>'),
  users: svg('<circle cx="9" cy="9" r="3.2"/><path d="M3.5 19c.8-3.2 3-5 5.5-5s4.7 1.8 5.5 5"/><path d="M16 6.5a3 3 0 010 5.6M17.5 14.3c1.6.7 2.6 2.3 3 4.7"/>'),
  coins: svg('<ellipse cx="12" cy="7" rx="6.5" ry="2.8"/><path d="M5.5 7v5c0 1.5 2.9 2.8 6.5 2.8s6.5-1.3 6.5-2.8V7"/><path d="M5.5 12v5c0 1.5 2.9 2.8 6.5 2.8s6.5-1.3 6.5-2.8v-5"/>'),
  tag: svg('<path d="M3.5 12.5V4h8.5l8.5 8.5-8.5 8.5z"/><circle cx="8" cy="8.5" r="1.5" fill="currentColor"/>'),
  trophy: svg('<path d="M8 4h8v5a4 4 0 01-8 0z"/><path d="M8 6H5a3 3 0 003 4M16 6h3a3 3 0 01-3 4"/><path d="M12 13v4M8.5 20h7"/>'),
  warning: svg('<path d="M12 4l9 16H3z"/><path d="M12 10v4.5"/><circle cx="12" cy="17.3" r="0.9" fill="currentColor"/>'),
  // Round 3: the Bank panel and the HUD debt chip.
  bank: svg('<path d="M3.5 9.5L12 4.5l8.5 5"/><path d="M6 10.5v7M10 10.5v7M14 10.5v7M18 10.5v7"/><path d="M3.5 20h17"/>'),
  // Round 4b: the storm-exposure overlay switch (a cloud with a bolt).
  storm: svg('<path d="M7.5 16.5h-1a4 4 0 01-.6-7.95A5.5 5.5 0 0116.6 8a3.75 3.75 0 01.9 7.4"/><path d="M13 12l-2.6 4.2h3.2L11.2 21" stroke-width="2"/>'),
};
