// The game without a connection: a service worker that keeps every file of one
// build and answers from those. offline/plugin.ts writes it into the build as
// sw.js, with VERSION and FILES in front of it.
//
// A new build is fetched beside the one in use and waits. The page puts it to
// work when it suits the player (src/ui/updates.ts), so a game never runs on
// files of two builds.

const FAMILY = 'light-speed-tycoon-';
const CACHE = FAMILY + VERSION;
const HOME = self.registration.scope;
const KEPT = new Set(FILES.map((file) => new URL(file, HOME).href));
/** Files under assets/ are named after what is in them: the same name is the same file. */
const neverChanges = (url) => url.startsWith(new URL('assets/', HOME).href);

async function keep(cache, url) {
  // An update only fetches what changed; the rest is copied from the last version.
  const copy = neverChanges(url) ? await caches.match(url, { ignoreVary: true }) : undefined;
  const answer = copy ?? (await fetch(url, { cache: neverChanges(url) ? 'default' : 'no-cache' }));
  // Not a sign-in page or an error in its place.
  if (!answer.ok || answer.redirected) throw new Error(`Could not keep ${url}: ${answer.status}`);
  await cache.put(url, answer);
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => Promise.all([...KEPT].map((url) => keep(cache, url)))));
});

self.addEventListener('activate', (event) => {
  const old = caches.keys().then((names) => Promise.all(names.filter((name) => name.startsWith(FAMILY) && name !== CACHE).map((name) => caches.delete(name))));
  // Also in charge of the page that brought it, so the connection may go during the first visit.
  event.waitUntil(old.then(() => self.clients.claim()));
});

self.addEventListener('message', (event) => {
  if (event.data === 'update') void self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // The page itself is one file, whatever ?seed= and the like say.
  const file = url.href === HOME || url.origin + url.pathname === `${HOME}index.html` ? HOME : url.origin + url.pathname;
  if (!KEPT.has(file)) return;
  event.respondWith(
    caches
      .open(CACHE)
      .then((cache) => cache.match(file, { ignoreVary: true }))
      // The browser may have cleared it to make room.
      .then((kept) => kept ?? fetch(request)),
  );
});
