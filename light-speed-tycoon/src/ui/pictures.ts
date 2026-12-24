// The game's little colour pictures: one symbol per thing the player deals
// with, in the map's own colours, so a card, a bubble or a panel can be read
// before a word of it is. (icons.ts holds the one-colour line icons for
// buttons.) Trusted markup: pictures never include game data.

/** Toy Town, in the picture's own flat shades. */
const C = {
  ink: '#23303A',
  paper: '#FFFFFF',
  cream: '#F6EBD3',
  grey: '#B9B4AA',
  greyDark: '#8E897F',
  amber: '#F6B93B',
  amberDark: '#D9951A',
  coral: '#E8553A',
  coralDark: '#BE3D25',
  teal: '#0E7A6D',
  tealLight: '#5FCDBF',
  purple: '#8B6CFF',
  purpleDark: '#6547DB',
  green: '#2E9E5B',
  greenDark: '#1F7A44',
  red: '#D3173F',
  sky: '#9BD3E6',
  wood: '#A9744A',
  cloud: '#5B6B8C',
  gold: '#F2C230',
  goldDark: '#C98F10',
} as const;

const svg = (body: string) => `<svg viewBox="0 0 32 32" width="32" height="32" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const house = (roof: string, dark: string, window: string = C.sky) =>
  svg(
    `<path d="M7 14h18v12a1.5 1.5 0 01-1.5 1.5h-15A1.5 1.5 0 017 26z" fill="${C.cream}"/><path d="M3.6 15.2L16 4.6l12.4 10.6" fill="${roof}" stroke="${roof}" stroke-width="2.4"/><path d="M22 6.2h3v5.4l-3-2.6z" fill="${dark}"/><rect x="9.5" y="17.5" width="5" height="5" rx="1" fill="${window}"/><path d="M18 27.5v-8a1 1 0 011-1h3a1 1 0 011 1v8z" fill="${dark}"/>`,
  );

const tower = (roof: string, dark: string) =>
  svg(
    `<rect x="7" y="6" width="18" height="22" rx="1.6" fill="${C.cream}"/><rect x="5.6" y="3.6" width="20.8" height="5" rx="1.6" fill="${roof}"/><g fill="${C.sky}"><rect x="10" y="11.4" width="4" height="4" rx=".8"/><rect x="18" y="11.4" width="4" height="4" rx=".8"/><rect x="10" y="17.6" width="4" height="4" rx=".8"/><rect x="18" y="17.6" width="4" height="4" rx=".8"/></g><rect x="13.4" y="23.4" width="5.2" height="4.6" rx=".8" fill="${dark}"/>`,
  );

const shop = (roof: string, dark: string) =>
  svg(
    `<rect x="5" y="10" width="22" height="17.5" rx="1.6" fill="${C.cream}"/><path d="M3.6 7a1.6 1.6 0 011.6-1.6h21.6A1.6 1.6 0 0128.4 7v5.4H3.6z" fill="${roof}"/><path d="M3.6 12.4a3.1 3.1 0 006.2 0 3.1 3.1 0 006.2 0 3.1 3.1 0 006.2 0 3.1 3.1 0 006.2 0" fill="${dark}"/><rect x="8" y="18" width="9" height="6" rx="1" fill="${C.sky}"/><path d="M20 27.5v-8.6a1 1 0 011-1h2.6a1 1 0 011 1v8.6z" fill="${dark}"/>`,
  );

const face = (color: string, mouth: string, extra = '') =>
  svg(
    `<circle cx="16" cy="16" r="12.4" fill="${color}"/><circle cx="11.6" cy="13.4" r="1.9" fill="${C.ink}"/><circle cx="20.4" cy="13.4" r="1.9" fill="${C.ink}"/><path d="${mouth}" fill="none" stroke="${C.ink}" stroke-width="2.3"/>${extra}`,
  );

const cloud = `<path d="M9.4 21.6a6 6 0 01-.7-11.9A7.8 7.8 0 0123.6 9a5.7 5.7 0 01.9 11.3c-.4.9-1 1.3-2 1.3z" fill="${C.cloud}"/>`;
const cabinetBody = `<rect x="7" y="6" width="18" height="19" rx="3" fill="${C.teal}"/><rect x="9" y="25" width="14" height="3" rx="1.2" fill="${C.greyDark}"/><path d="M16 9v13" stroke="${C.tealLight}" stroke-width="1.6"/><circle cx="12" cy="11" r="1.5" fill="#7CF0DF"/><circle cx="20" cy="11" r="1.5" fill="#7CF0DF"/>`;

export const PICTURES = {
  // Buildings by what they are to you: grey no fiber, amber ready for service, coral a customer (the map's own roofs).
  houseNone: house(C.grey, C.greyDark),
  house: house(C.amber, C.amberDark),
  houseCustomer: house(C.coral, C.coralDark, C.gold),
  towerNone: tower(C.grey, C.greyDark),
  tower: tower(C.amber, C.amberDark),
  towerCustomer: tower(C.coral, C.coralDark),
  shopNone: shop(C.grey, C.greyDark),
  shop: shop(C.amber, C.amberDark),
  shopCustomer: shop(C.coral, C.coralDark),
  // The network.
  air: svg(
    `<path d="M8 28V6M24 28V6" stroke="${C.wood}" stroke-width="3.2"/><path d="M4.6 9h6.8M20.6 9h6.8" stroke="${C.wood}" stroke-width="2.6"/><path d="M8 11c4 6.6 12 6.6 16 0" fill="none" stroke="${C.purple}" stroke-width="3.4"/>`,
  ),
  ground: svg(
    `<rect x="2.5" y="6.5" width="27" height="19" rx="3" fill="#C99F72"/><path d="M2.5 11.6V9.5a3 3 0 013-3h21a3 3 0 013 3v2.1z" fill="#CDE8B5"/><path d="M5 19h22" stroke="${C.teal}" stroke-width="5.4"/><path d="M7 17.9h18" stroke="${C.tealLight}" stroke-width="1.6"/>`,
  ),
  cabinet: svg(cabinetBody),
  cabinetFull: svg(`${cabinetBody}<circle cx="24" cy="8" r="6.6" fill="${C.red}" stroke="${C.paper}" stroke-width="1.6"/><path d="M24 5v3.6M24 11h.01" stroke="${C.paper}" stroke-width="2.2"/>`),
  splitter: svg(
    `<rect x="4" y="12" width="9" height="8" rx="2" fill="${C.teal}"/><path d="M13 16h5M18 16l8-8M18 16h9M18 16l8 8" fill="none" stroke="${C.tealLight}" stroke-width="2.6"/><circle cx="26.4" cy="7.6" r="2.4" fill="${C.amber}"/><circle cx="27" cy="16" r="2.4" fill="${C.amber}"/><circle cx="26.4" cy="24.4" r="2.4" fill="${C.amber}"/>`,
  ),
  co: svg(
    `<rect x="4" y="9" width="24" height="18.5" rx="2.4" fill="${C.teal}"/><rect x="2.8" y="6" width="26.4" height="5" rx="1.8" fill="#0A5C52"/><g fill="#7CF0DF"><rect x="7.5" y="14.6" width="6.4" height="2.4" rx="1.2"/><rect x="7.5" y="18.8" width="6.4" height="2.4" rx="1.2"/></g><path d="M18.5 27.5v-9a1 1 0 011-1h4a1 1 0 011 1v9z" fill="${C.paper}"/>`,
  ),
  globe: svg(
    `<circle cx="16" cy="16" r="12.4" fill="${C.sky}"/><path d="M16 3.6c-4.6 3.4-6.8 7.6-6.8 12.400s2.200 9 6.800 12.400c4.600-3.400 6.800-7.600 6.800-12.400S20.600 7 16 3.600zM4.400 12h23.200M4.400 20h23.200" fill="none" stroke="${C.paper}" stroke-width="2"/><circle cx="16" cy="16" r="12.4" fill="none" stroke="${C.teal}" stroke-width="2.4"/>`,
  ),
  noLink: svg(
    `<path d="M4 21c4-8 7-8 9-6M28 11c-4 8-7 8-9 6" fill="none" stroke="${C.greyDark}" stroke-width="3.6"/><path d="M12.6 8l2 3.4M19.4 24l-2-3.4M20 8.6l-2.2 2.8M12 23.4l2.2-2.8" stroke="${C.red}" stroke-width="2.4"/>`,
  ),
  dots: svg(`<g fill="${C.teal}"><circle cx="8" cy="8" r="3"/><circle cx="16" cy="8" r="3"/><circle cx="24" cy="8" r="3"/><circle cx="8" cy="16" r="3"/><circle cx="16" cy="16" r="3"/></g><g fill="${C.grey}"><circle cx="24" cy="16" r="3"/><circle cx="8" cy="24" r="3"/><circle cx="16" cy="24" r="3"/><circle cx="24" cy="24" r="3"/></g>`),
  pole: svg(`<path d="M16 29V4" stroke="${C.wood}" stroke-width="4"/><path d="M8 8.5h16M10 14h12" stroke="${C.wood}" stroke-width="2.8"/>`),
  noPoles: svg(`<path d="M16 29V4" stroke="${C.grey}" stroke-width="4"/><path d="M8 8.5h16M10 14h12" stroke="${C.grey}" stroke-width="2.8"/><path d="M6 26L26 6" stroke="${C.red}" stroke-width="3.2"/>`),
  // Work and weather.
  digger: svg(
    `<rect x="3" y="23" width="17" height="5" rx="2.5" fill="${C.ink}"/><path d="M5 22.4V16a2 2 0 012-2h8v8.4z" fill="${C.amber}"/><rect x="7.4" y="9" width="7" height="6" rx="1.2" fill="${C.sky}"/><path d="M15 18.4l6.6-9.6 5 6.4" fill="none" stroke="${C.amberDark}" stroke-width="3"/><path d="M24.4 15.6h5l-1.2 5a2 2 0 01-2 1.4h-1.8z" fill="${C.ink}"/>`,
  ),
  cone: svg(`<path d="M13.6 5.4a2.5 2.5 0 014.8 0L24 25H8z" fill="#F08C00"/><path d="M11.8 12.6h8.4l1.4 5H10.4z" fill="${C.paper}"/><rect x="4.4" y="24" width="23.2" height="4" rx="2" fill="#C96F00"/>`),
  crew: svg(`<circle cx="16" cy="13" r="6" fill="#EFC7A0"/><path d="M8.6 11.4a7.4 7.4 0 0114.8 0z" fill="${C.amber}"/><rect x="6.4" y="10.6" width="19.2" height="2.6" rx="1.3" fill="${C.amberDark}"/><path d="M5.6 28.4c.6-5.6 4.8-8.4 10.4-8.4s9.8 2.8 10.4 8.4z" fill="#F08C00"/><path d="M12 20.6l1 7.8M20 20.6l-1 7.8" stroke="${C.gold}" stroke-width="2.4"/>`),
  storm: svg(`${cloud}<path d="M17.4 16.4l-4.6 7h4.4l-2 6.2 6.4-8.4h-4.4l2.2-4.8z" fill="${C.gold}" stroke="${C.paper}" stroke-width="1"/>`),
  down: svg(`<circle cx="16" cy="16" r="13" fill="${C.red}"/><path d="M18.4 5.6l-8 11.6h5L13.6 26.4l8-11.8h-5z" fill="${C.paper}"/>`),
  wrench: svg(`<path d="M20.4 4.4a7.4 7.4 0 00-7 9.8L4.8 22.8a3.1 3.1 0 004.4 4.4l8.6-8.6a7.4 7.4 0 009.4-9.4l-4.4 4.4-4-1-1-4 4.2-4a7 7 0 00-1.6-.2z" fill="${C.cloud}"/><circle cx="7.4" cy="24.6" r="1.2" fill="${C.paper}"/>`),
  rock: svg(`<path d="M4 25l4-11 7-5 8 3 5 13z" fill="#8D7B61"/><path d="M8 14l7-5 2 7-6 4z" fill="#B5A285"/><path d="M23 12l-6 4 4 9h7z" fill="#75654E"/>`),
  tree: svg(`<rect x="14" y="19" width="4" height="9" rx="1.4" fill="${C.wood}"/><circle cx="16" cy="13" r="9" fill="${C.green}"/><circle cx="12.6" cy="10.4" r="3.2" fill="#58BD7E"/>`),
  clock: svg(`<circle cx="16" cy="16" r="12.4" fill="${C.paper}" stroke="${C.cloud}" stroke-width="3"/><path d="M16 9v7.4l5 3" fill="none" stroke="${C.ink}" stroke-width="2.8"/>`),
  calendar: svg(`<rect x="4" y="6" width="24" height="22" rx="3" fill="${C.paper}" stroke="${C.cloud}" stroke-width="2"/><path d="M4 12.6V9a3 3 0 013-3h18a3 3 0 013 3v3.6z" fill="${C.coral}"/><path d="M10 3.6v5M22 3.6v5" stroke="${C.ink}" stroke-width="2.4"/><g fill="${C.cloud}"><circle cx="10.4" cy="17.6" r="1.7"/><circle cx="16" cy="17.6" r="1.7"/><circle cx="21.6" cy="17.6" r="1.7"/><circle cx="10.4" cy="23" r="1.7"/><circle cx="16" cy="23" r="1.7"/></g>`),
  ruler: svg(`<rect x="1.6" y="11" width="28.8" height="10" rx="2" transform="rotate(-24 16 16)" fill="${C.gold}"/><path d="M7.4 16.4l1.4 3M12 14.4l2 4.4M16.8 12.2l1.4 3M21.4 10.2l2 4.4" stroke="${C.goldDark}" stroke-width="1.8"/>`),
  // Money and people.
  coin: svg(`<circle cx="16" cy="16" r="12.4" fill="${C.gold}"/><circle cx="16" cy="16" r="9.2" fill="none" stroke="${C.goldDark}" stroke-width="1.8"/><path d="M19.6 12.2c-.8-1.2-2-1.8-3.6-1.8-2.1 0-3.7 1-3.7 2.7 0 3.8 7.6 1.8 7.6 5.7 0 1.8-1.7 2.9-3.9 2.9-1.8 0-3.1-.7-3.9-2M16 8.4v15.2" fill="none" stroke="${C.goldDark}" stroke-width="2.1"/>`),
  cash: svg(`<rect x="2.6" y="12" width="24" height="13.4" rx="2.4" fill="${C.greenDark}"/><rect x="5.4" y="7.6" width="24" height="13.4" rx="2.4" fill="${C.green}"/><circle cx="17.4" cy="14.3" r="3.9" fill="#BFE8CD"/><circle cx="9.4" cy="14.3" r="1.2" fill="#BFE8CD"/><circle cx="25.4" cy="14.3" r="1.2" fill="#BFE8CD"/>`),
  refund: svg(`<circle cx="18" cy="17" r="10.6" fill="${C.gold}"/><circle cx="18" cy="17" r="7.6" fill="none" stroke="${C.goldDark}" stroke-width="1.6"/><path d="M13 5L6 9.4l6.4 5" fill="none" stroke="${C.green}" stroke-width="3.2"/><path d="M6.4 9.4H15" stroke="${C.green}" stroke-width="3.2"/>`),
  tag: svg(`<path d="M4 15.4V6a2 2 0 012-2h9.4a3 3 0 012.1.9l10 10a2.6 2.6 0 010 3.7l-8.9 8.9a2.6 2.6 0 01-3.7 0l-10-10A3 3 0 014 15.4z" fill="${C.coral}"/><circle cx="10" cy="10" r="2.5" fill="${C.paper}"/>`),
  bank: svg(`<path d="M3 12L16 4l13 8v2H3z" fill="${C.purpleDark}"/><g fill="#CFC4FF"><rect x="6" y="15" width="3.8" height="9"/><rect x="14.1" y="15" width="3.8" height="9"/><rect x="22.2" y="15" width="3.8" height="9"/></g><rect x="3" y="24.4" width="26" height="4" rx="1.4" fill="${C.purpleDark}"/>`),
  people: svg(`<circle cx="21.6" cy="11" r="4.4" fill="${C.amber}"/><path d="M14.6 26c.4-5.4 3-8.4 7-8.4s6.8 3 7.2 8.4z" fill="${C.amberDark}"/><circle cx="11.4" cy="12" r="5.2" fill="${C.coral}"/><path d="M2.8 28c.5-6 3.8-9.4 8.6-9.4S19.5 22 20 28z" fill="${C.coralDark}"/>`),
  join: svg(`<circle cx="13" cy="11" r="5.6" fill="${C.coral}"/><path d="M3.4 28c.6-6.4 4.2-10 9.6-10s9 3.6 9.6 10z" fill="${C.coralDark}"/><circle cx="24.4" cy="9.6" r="5.6" fill="${C.green}"/><path d="M24.4 7v5.2M21.8 9.6h5.2" stroke="${C.paper}" stroke-width="2"/>`),
  leave: svg(`<circle cx="13" cy="11" r="5.6" fill="${C.grey}"/><path d="M3.4 28c.6-6.4 4.2-10 9.6-10s9 3.6 9.6 10z" fill="${C.greyDark}"/><circle cx="24.4" cy="9.6" r="5.6" fill="${C.red}"/><path d="M21.8 9.6h5.2" stroke="${C.paper}" stroke-width="2"/>`),
  happy: face('#7ED199', 'M10 19.2c2.6 4.4 9.4 4.4 12 0'),
  okay: face(C.gold, 'M10.6 21h10.8'),
  sad: face('#F2907C', 'M10 22.8c2.6-4.2 9.4-4.2 12 0'),
  megaphone: svg(`<path d="M5 13.4a2 2 0 012-2h5l11.4-6a1.4 1.4 0 012 1.2v18.8a1.4 1.4 0 01-2 1.2L12 20.6H7a2 2 0 01-2-2z" fill="${C.coral}"/><path d="M12 11.4v9.2H7a2 2 0 01-2-2v-5.2a2 2 0 012-2z" fill="${C.coralDark}"/><path d="M8.6 20.6h4.2l1.4 6.2a1.2 1.2 0 01-1.2 1.4h-1.8a1.6 1.6 0 01-1.5-1.2z" fill="${C.ink}"/><path d="M28.4 12.6a5 5 0 010 6.8" fill="none" stroke="${C.amber}" stroke-width="2.6"/>`),
  trophy: svg(`<path d="M9 4h14v8a7 7 0 01-14 0z" fill="${C.gold}"/><path d="M9 6.4H4.6c0 4.6 1.8 6.8 5 7M23 6.4h4.4c0 4.6-1.8 6.8-5 7" fill="none" stroke="${C.goldDark}" stroke-width="2.4"/><path d="M14 18h4v5h-4z" fill="${C.goldDark}"/><rect x="9" y="23" width="14" height="5" rx="1.6" fill="${C.wood}"/>`),
  shield: svg(`<path d="M16 3.6l10.4 3.6v8c0 6.4-4 10.6-10.4 13.2C9.6 25.8 5.6 21.6 5.6 15.2v-8z" fill="${C.teal}"/><path d="M11 15.6l3.6 3.8 6.6-7.4" fill="none" stroke="${C.paper}" stroke-width="3"/>`),
  bulb: svg(`<path d="M16 3.6a9 9 0 00-5.4 16.2c1 .8 1.4 1.6 1.4 2.8h8c0-1.2.4-2 1.4-2.8A9 9 0 0016 3.6z" fill="${C.gold}"/><path d="M12.4 25h7.2M13.6 28h4.8" stroke="${C.cloud}" stroke-width="2.4"/><path d="M13 13.6l3 3 3-3M16 16.6v6" fill="none" stroke="${C.goldDark}" stroke-width="1.8"/>`),
  books: svg(`<path d="M16 8c-3-2.4-7-3-12-2.600v19c5-.4 9 .2 12 2.6 3-2.4 7-3 12-2.600v-19c-5-.4-9 .2-12 2.600z" fill="${C.teal}"/><path d="M16 9.600c-2.6-1.8-5.8-2.4-9.6-2.200v14.800c3.8-.2 7 .4 9.6 2.2 2.6-1.8 5.8-2.4 9.6-2.200V7.400c-3.8-.2-7 .4-9.6 2.200z" fill="${C.paper}"/><path d="M16 9.600v14.800M9 11.600c1.6 0 3 .2 4.4.6M9 15.600c1.6 0 3 .2 4.4.6M23 11.600c-1.6 0-3 .2-4.4.6M23 15.600c-1.6 0-3 .2-4.4.6" fill="none" stroke="${C.tealLight}" stroke-width="1.6"/>`),
  headset: svg(
    `<path d="M6 19v-3a10 10 0 0120 0v3" fill="none" stroke="${C.ink}" stroke-width="2.8"/><rect x="3.6" y="16.4" width="6.4" height="9.6" rx="3" fill="${C.teal}"/><rect x="22" y="16.4" width="6.4" height="9.6" rx="3" fill="${C.teal}"/><path d="M25.4 26c0 2-2.4 3-6 3" fill="none" stroke="${C.ink}" stroke-width="2.2"/><circle cx="18.4" cy="28.6" r="2.1" fill="${C.coral}"/>`,
  ),
  pin: svg(`<path d="M16 29.500S6 19.6 6 12.600a10 10 0 0120 0c0 7-10 16.9-10 16.900z" fill="${C.coral}"/><circle cx="16" cy="12.6" r="4" fill="${C.paper}"/>`),
  tv: svg(
    `<path d="M11 3.600l5 5 5-5" fill="none" stroke="${C.greyDark}" stroke-width="2.4"/><rect x="3" y="8" width="26" height="19" rx="3.6" fill="${C.wood}"/><rect x="6" y="11" width="15.6" height="13" rx="2.4" fill="${C.sky}"/><circle cx="25.2" cy="14.4" r="1.7" fill="${C.cream}"/><circle cx="25.2" cy="20" r="1.7" fill="${C.cream}"/>`,
  ),
  // Ways to advertise.
  hangers: svg(
    `<rect x="3" y="2.6" width="17" height="27" rx="1.8" fill="${C.wood}"/><circle cx="16" cy="15.6" r="2.4" fill="${C.gold}"/><path d="M12 13.400h15.4a1.6 1.6 0 011.6 1.600v12.400a1.6 1.6 0 01-1.6 1.600H16.600A1.6 1.6 0 0115 27.400V17" fill="${C.paper}" stroke="${C.teal}" stroke-width="2"/><path d="M19 19.600h6M19 23.600h4" stroke="${C.coral}" stroke-width="2.2"/>`,
  ),
  doorToDoor: svg(
    `<circle cx="10" cy="9" r="4.4" fill="${C.wood}"/><path d="M2.6 27.500c0-7 2.8-11 7.4-11s7.4 4 7.4 11z" fill="${C.teal}"/><path d="M15.8 20.500l5-4.5" stroke="${C.wood}" stroke-width="3.2"/><rect x="20.5" y="5" width="9" height="22.5" rx="1.4" fill="${C.coral}"/><circle cx="23" cy="17" r="1.3" fill="${C.gold}"/><path d="M17.4 9.400l1.6.8M17.8 13h1.4" stroke="${C.amber}" stroke-width="1.8"/>`,
  ),
  mail: svg(
    `<rect x="2.6" y="7" width="26.8" height="18.4" rx="2.4" fill="${C.cream}"/><path d="M3.6 8.800L16 18.4 28.4 8.8" fill="none" stroke="${C.wood}" stroke-width="2.2"/><circle cx="25" cy="8.4" r="5" fill="${C.coral}"/><path d="M25 6v4.800M22.6 8.400h4.8" stroke="${C.paper}" stroke-width="1.8"/>`,
  ),
  social: svg(
    `<rect x="7.4" y="2.6" width="15" height="26.8" rx="3.2" fill="${C.ink}"/><rect x="9.4" y="5.8" width="11" height="19" rx="1" fill="${C.sky}"/><path d="M16.6 12.200c0-2.6 1.9-4.4 4.3-4.400h4.600c2.4 0 4.3 1.8 4.3 4.200s-1.9 4.2-4.3 4.200h-1.700l-3.4 3.200v-3.300c-2.2-.2-3.8-1.8-3.8-3.900z" fill="${C.purple}"/><path d="M23.2 14.600s-2.7-1.5-2.7-3.100c0-1.7 2.2-1.9 2.7-.5.5-1.4 2.7-1.2 2.7.5 0 1.6-2.7 3.1-2.7 3.100z" fill="${C.paper}"/>`,
  ),
  radio: svg(
    `<path d="M9 10.500L24.6 4" stroke="${C.greyDark}" stroke-width="2.2"/><rect x="2.6" y="10" width="26.8" height="17.6" rx="3" fill="${C.amber}"/><circle cx="10.6" cy="18.8" r="5" fill="${C.ink}"/><circle cx="10.6" cy="18.8" r="1.9" fill="${C.greyDark}"/><rect x="18.4" y="13.6" width="8" height="3.8" rx="1" fill="${C.paper}"/><circle cx="20" cy="22.4" r="1.6" fill="${C.amberDark}"/><circle cx="25" cy="22.4" r="1.6" fill="${C.amberDark}"/>`,
  ),
  events: svg(
    `<path d="M16 3v4" stroke="${C.wood}" stroke-width="2"/><path d="M16 2.600l6 2-6 2.200z" fill="${C.teal}"/><path d="M5.6 16.500h20.800V28H5.600z" fill="${C.cream}"/><path d="M16 6.600c3 4 7.6 7 12.6 8.400v2.600H3.400V15C8.4 13.6 13 10.6 16 6.600z" fill="${C.coral}"/><path d="M16 6.600c1.3 4 2.4 7 2.8 11h-5.600c.4-4 1.5-7 2.8-11z" fill="${C.paper}"/><path d="M12.4 28v-5.400a3.6 3.6 0 017.2 0V28z" fill="${C.coralDark}"/>`,
  ),
  // How a month of it went, worst first: a deflated balloon, a small spark, a firm tick, a star.
  flop: svg(`<circle cx="16" cy="16" r="13" fill="${C.grey}"/><path d="M8.5 13l5 5.5 3.5-3.5 6.5 7M23.5 16.600V22H18" fill="none" stroke="${C.paper}" stroke-width="3"/>`),
  weak: svg(`<circle cx="16" cy="16" r="13" fill="${C.amber}"/><path d="M8.6 18.400c2.4-4.4 5-4.4 7.4-1.600s5 2.8 7.4-1.6" fill="none" stroke="${C.paper}" stroke-width="3"/>`),
  solid: svg(`<circle cx="16" cy="16" r="13" fill="${C.teal}"/><path d="M8.5 21l5-5.5 3.5 3.5 6.5-7M23.5 17.400V12H18" fill="none" stroke="${C.paper}" stroke-width="3"/>`),
  hit: svg(
    `<circle cx="16" cy="16" r="13" fill="${C.purple}"/><path d="M16 6.800l2.8 5.8 6.3.8-4.6 4.4 1.2 6.3-5.7-3.1-5.7 3.1 1.2-6.3-4.6-4.4 6.3-.8z" fill="${C.gold}"/>`,
  ),
  // Doing something.
  trash: svg(`<path d="M7.4 10h17.2l-1.4 16a2.4 2.4 0 01-2.4 2.2h-9.6A2.4 2.4 0 018.8 26z" fill="${C.greyDark}"/><rect x="5" y="6.6" width="22" height="3.8" rx="1.9" fill="${C.ink}"/><path d="M12.6 6.4V5.2a1.6 1.6 0 011.6-1.6h3.6a1.6 1.6 0 011.6 1.6v1.2" fill="none" stroke="${C.ink}" stroke-width="2.2"/><path d="M13 14.4l.6 9M19 14.4l-.6 9" stroke="${C.cream}" stroke-width="2"/>`),
  check: svg(`<circle cx="16" cy="16" r="12.8" fill="${C.green}"/><path d="M10 16.6l4.2 4.4 8-9" fill="none" stroke="${C.paper}" stroke-width="3.4"/>`),
  stop: svg(`<circle cx="16" cy="16" r="12.8" fill="${C.red}"/><path d="M11 11l10 10M21 11L11 21" stroke="${C.paper}" stroke-width="3.4"/>`),
  warn: svg(`<path d="M13.8 5.4a2.6 2.6 0 014.4 0l10.6 18.2a2.6 2.6 0 01-2.2 3.9H5.4a2.6 2.6 0 01-2.2-3.9z" fill="${C.amber}"/><path d="M16 12v6.4" stroke="${C.ink}" stroke-width="3"/><circle cx="16" cy="22.8" r="1.7" fill="${C.ink}"/>`),
  tap: svg(`<circle cx="13" cy="10.4" r="8" fill="${C.sky}" opacity=".55"/><path d="M11 21.6V10.4a2.1 2.1 0 014.2 0v6.8l7 1.4a3.2 3.2 0 012.5 3.6l-.9 5.2a2 2 0 01-2 1.6h-6.4a3 3 0 01-2.4-1.2l-5-6.6a1.9 1.9 0 013-2.3z" fill="#EFC7A0" stroke="${C.ink}" stroke-width="1.7"/>`),
  click: svg(`<path d="M9 4.6l16.4 12-7 1.3 4 7.7-4.2 2.2-4-7.8-5.2 5z" fill="${C.ink}" stroke="${C.paper}" stroke-width="1.6"/>`),
  release: svg(`<path d="M16 3.6v10M11.6 9.8l4.4 4.6 4.4-4.6" fill="none" stroke="${C.green}" stroke-width="3.2"/><path d="M5 18v6.4a3 3 0 003 3h16a3 3 0 003-3V18" fill="none" stroke="${C.cloud}" stroke-width="3.2"/>`),
  arrow: svg(`<path d="M5 16h20M17.6 8.6L25 16l-7.4 7.4" fill="none" stroke="${C.cloud}" stroke-width="3.6"/>`),
} as const;

export type PictureId = keyof typeof PICTURES;
