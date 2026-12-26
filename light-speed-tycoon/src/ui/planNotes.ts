// Juno's notes on a plan the player drew (planDraft.ts): at most a handful,
// each one change with what it does to the homes and the price. First what the
// plan cannot work without (a way to the CO, a cabinet), then what makes it
// better: a street worth adding, one worth skipping, a better corner for a
// cabinet, overhead or underground. Every note is checked by pricing the plan
// with the change made, so its figures are the ones the totals will show. A
// note is a change to accept or ignore; nothing happens by itself. One comes
// unasked: homes that Juno's plan reached and the changed one leaves out. Pure.

import { CABINET_REACH_FT, CPP_TARGET } from '../sim/balance';
import { plannedService, spanCharges } from '../sim/network';
import { cornerName, segmentsAtNode, segmentsWithin, shortestPath } from '../sim/streets';
import type { CableMethod, GameState, NodeId, SegmentId, StreetSegment } from '../sim/types';
import { exposureBand, lifetimeMethodCost, preferredMethod, segmentExposure } from '../sim/weather';
import { formatFeet, formatMoney, plural } from './format';
import { unitsOn } from './ideas';
import type { PictureId } from './pictures';
import { edited, isEmpty, penciledIn, totalsOf, worthOf } from './planDraft';
import type { Draft, Edit, Worth } from './planDraft';

export type NoteKind = 'miss' | 'link' | 'cabinet' | 'move' | 'add' | 'skip' | 'bury' | 'hang';

export interface PlanNote {
  /** Names the note for as long as it is about the same thing: an ignored one stays away. */
  key: string;
  kind: NoteKind;
  pic: PictureId;
  /** What to do, at most NOTE_WORDS words besides the street's name. */
  text: string;
  /** Why, in a sentence. */
  why: string;
  edit: Edit;
  /** Where it is: the streets it is about, or a corner. */
  segments: SegmentId[];
  node: NodeId | null;
  /** What accepting it changes. */
  cost: number;
  homes: number;
}

/** The longest a note may be, a street's name aside. */
export const NOTE_WORDS = 5;
/** The most notes at a time, and of one kind. */
export const MAX_NOTES = 4;
const MAX_OF_KIND = 2;
/** A street is worth skipping when its homes cost this many times the target. */
const SKIP_OVER = 1.5;
/** A move has to pass this many homes more, or save this much for the same. */
const MOVE_HOMES = 4;
/** Corners tried around a cabinet. */
const MOVE_FT = 900;
/** A change of method has to save this much over the years. */
const METHOD_SAVES = 1_500;
/** Less than this saved is not worth a note. */
const SKIP_SAVES = 2_500;

/** Fewer homes than this left out go without a word. */
const MISS_HOMES = 3;

const MISSING = 1e6;

/**
 * What Juno says without being asked: the homes `from` reached (Juno's plan
 * before it was changed, or the plan for the place before) that this draft
 * leaves out, and the cheapest way to have most of them back. `name`: what
 * that plan is called. Null when next to nobody is left out.
 */
export function missNote(state: GameState, draft: Draft, from: Draft, name: string): PlanNote | null {
  if (isEmpty(draft)) return null;
  const { city } = state;
  const now = worthOf(state, draft);
  const reached = new Set(now.lit);
  const lost = worthOf(state, from).lit.filter((id) => !reached.has(id) && unitsOn(state, id) > 0);
  const homes = lost.reduce((n, id) => n + unitsOn(state, id), 0);
  if (homes < MISS_HOMES) return null;

  // Only those streets, or all of that plan's cable, or its cabinets too.
  const gone = [...from.cable].filter(([id]) => !draft.cable.has(id));
  const cabinets = from.cabinets.filter((n) => !draft.cabinets.includes(n));
  const tries = [{ lay: gone.filter(([id]) => lost.includes(id)) }, { lay: gone }, { lay: gone, place: cabinets }]
    .map((edit) => ({ edit: edit as Edit, worth: worthOf(state, edited(draft, edit)) }))
    .filter(({ worth }) => worth.homes > now.homes);
  const most = Math.max(0, ...tries.map((t) => t.worth.homes));
  const each = ({ worth }: { worth: Worth }) => (worth.cost - now.cost) / (worth.homes - now.homes);
  const [best] = tries.filter((t) => t.worth.homes - now.homes >= (most - now.homes) / 2).sort((a, b) => each(a) - each(b));
  if (!best) return null;
  // Leave out the cable that is not needed for it any more.
  let { edit, worth } = best;
  for (const [id] of best.edit.lay ?? []) {
    const less: Edit = { ...edit, lay: edit.lay!.filter(([other]) => other !== id) };
    const without = worthOf(state, edited(draft, less));
    if (without.homes >= worth.homes && without.cost < worth.cost) [edit, worth] = [less, without];
  }

  const streets = [...new Set(lost.map((id) => (city.segments[id] as StreetSegment).name))];
  const named = streets.length <= 3 ? listed(streets) : `${streets.slice(0, 2).join(', ')} and ${streets.length - 2} more streets`;
  return {
    key: 'miss',
    kind: 'miss',
    pic: 'houseNone',
    text: `Reach ${plural(worth.homes - now.homes, 'more home', 'more homes')}`,
    why: `${name} reached ${named}. This one leaves those homes dark.`,
    edit,
    segments: lost,
    node: null,
    cost: worth.cost - now.cost,
    homes: worth.homes - now.homes,
  };
}

const listed = (words: readonly string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

/** Up to MAX_NOTES notes on `draft`, what it needs most first. `ignored`: keys not to bring up again. */
export function junoNotes(state: GameState, draft: Draft, ignored: ReadonlySet<string> = new Set()): PlanNote[] {
  if (isEmpty(draft)) return [];
  const { city, network } = state;
  const totals = totalsOf(state, draft);
  const base: Worth = totals;
  const cabled = new Set(network.spans.map((s) => s.segment));
  const segment = (id: SegmentId) => city.segments[id] as StreetSegment;
  const notes: { note: PlanNote; score: number }[] = [];
  const add = (note: Omit<PlanNote, 'cost' | 'homes'>, worth: Worth, score: number) => {
    if (!ignored.has(note.key)) notes.push({ note: { ...note, cost: worth.cost - base.cost, homes: worth.homes - base.homes }, score });
  };
  const worthWith = (edit: Edit) => worthOf(state, edited(draft, edit));
  const ghost = penciledIn(state, draft);
  const planned = plannedService(ghost);

  // A piece with no way to the CO: the cheapest street route to it.
  const { loose } = totals;
  const end = loose.cabinets[0] ?? (loose.segments[0] === undefined ? undefined : segment(loose.segments[0]).a);
  if (end !== undefined) {
    const free = (id: SegmentId) => cabled.has(id) || draft.cable.has(id);
    const way = shortestPath(city, city.coNode, end, (s) => (free(s.id) ? s.lengthFt / 1e6 : spanCharges(s, preferredMethod(state, s)).total)) ?? [];
    const fresh = way.filter((id) => !free(id));
    if (fresh.length > 0) {
      const edit: Edit = { lay: fresh.map((id) => [id, preferredMethod(state, segment(id))] as const) };
      const feet = fresh.reduce((n, id) => n + segment(id).lengthFt, 0);
      add({ key: 'link', kind: 'link', pic: 'noLink', text: 'Link this to the CO', why: `No light gets here yet. The cheapest way in is ${formatFeet(feet)} of cable.`, edit, segments: fresh, node: null }, worthWith(edit), 2 * MISSING);
    }
  }

  // Streets with homes and no cabinet near enough: the corner that lights the most of them.
  const dark = totals.dark.filter((id) => planned.connectedSegments.has(id));
  if (dark.length > 0) {
    const taken = new Set(ghost.network.cabinets.map((c) => c.node));
    let best: { node: NodeId; worth: Worth } | null = null;
    for (const node of new Set(dark.flatMap((id) => [segment(id).a, segment(id).b]))) {
      if (taken.has(node)) continue;
      const worth = worthWith({ place: [node] });
      if (!best || worth.homes > best.worth.homes) best = { node, worth };
    }
    const homes = best ? best.worth.homes - base.homes : 0;
    // The first cabinet is needed whatever it costs; another one has to earn its place.
    if (best && homes > 0 && (base.homes === 0 || (best.worth.cost - base.cost) / homes <= CPP_TARGET)) {
      const corner = cornerName(city, best.node);
      add({ key: `cabinet:${best.node}`, kind: 'cabinet', pic: 'cabinet', text: 'Put a cabinet here', why: `${plural(homes, 'home')} along your cable ${homes === 1 ? 'needs' : 'need'} a cabinet closer by. ${corner} is the best corner for one.`, edit: { place: [best.node] }, segments: [], node: best.node }, best.worth, MISSING);
    }
  }
  const ready = base.homes > 0;

  if (ready) {
    // A better corner for a cabinet of the plan.
    for (const node of draft.cabinets) {
      let best: { node: NodeId; worth: Worth; gain: number } | null = null;
      const near = segmentsWithin(city, node, MOVE_FT, (s) => planned.connectedSegments.has(s.id));
      const taken = new Set(ghost.network.cabinets.map((c) => c.node));
      for (const to of new Set(near.flatMap(({ segment: id }) => [segment(id).a, segment(id).b]))) {
        if (taken.has(to) || !segmentsAtNode(city, to).some((id) => planned.connectedSegments.has(id))) continue;
        const worth = worthWith({ take: [node], place: [to] });
        const gain = worth.homes - base.homes;
        if (gain >= MOVE_HOMES && (!best || gain > best.gain)) best = { node: to, worth, gain };
      }
      if (best) {
        add(
          { key: `move:${node}`, kind: 'move', pic: 'pin', text: 'Move the cabinet here', why: `From ${cornerName(city, best.node)} the same cable passes ${plural(best.gain, 'more home', 'more homes')}.`, edit: { take: [node], place: [best.node] }, segments: [], node: best.node },
          best.worth,
          best.gain * CPP_TARGET,
        );
      }
    }

    // Streets next to the plan, near enough to a cabinet, with homes cheaper than the plan's own.
    const most = Math.min(CPP_TARGET, totals.cpp ?? CPP_TARGET);
    const nextTo = new Map<string, SegmentId[]>();
    for (const { node } of ghost.network.cabinets) {
      for (const { segment: id } of segmentsWithin(city, node, CABINET_REACH_FT)) {
        const s = segment(id);
        if (planned.connectedSegments.has(id) || draft.cable.has(id) || unitsOn(state, id) === 0) continue;
        if (![s.a, s.b].some((n) => segmentsAtNode(city, n).some((o) => planned.connectedSegments.has(o)))) continue;
        const known = nextTo.get(s.name) ?? [];
        if (!known.includes(id)) nextTo.set(s.name, [...known, id]);
      }
    }
    for (const [name, ids] of nextTo) {
      const good = ids.filter((id) => {
        const worth = worthWith({ lay: [[id, preferredMethod(state, segment(id))]] });
        return worth.homes > base.homes && (worth.cost - base.cost) / (worth.homes - base.homes) <= most;
      });
      if (good.length === 0) continue;
      const edit: Edit = { lay: good.map((id) => [id, preferredMethod(state, segment(id))] as const) };
      const worth = worthWith(edit);
      const homes = worth.homes - base.homes;
      const cost = worth.cost - base.cost;
      add({ key: `add:${name}`, kind: 'add', pic: 'house', text: `Add ${name}`, why: `It is right beside your plan: ${plural(homes, 'home')} at about ${formatMoney(cost / homes)} each.`, edit, segments: good, node: null }, worth, homes * CPP_TARGET - cost);
    }

    // Streets whose homes cost too much, or that light nobody: only where nothing else hangs on them.
    if (loose.segments.length === 0) {
      const dear = new Map<string, SegmentId[]>();
      for (const id of draft.cable.keys()) {
        const worth = worthWith({ erase: [id] });
        const [homes, saved] = [base.homes - worth.homes, base.cost - worth.cost];
        const cutsOff = hasLoose(state, edited(draft, { erase: [id] }));
        if (cutsOff || saved <= SKIP_OVER * CPP_TARGET * homes || homes < 0) continue;
        dear.set(segment(id).name, [...(dear.get(segment(id).name) ?? []), id]);
      }
      for (const [name, ids] of dear) {
        const edit: Edit = { erase: ids };
        const worth = worthWith(edit);
        const [homes, saved] = [base.homes - worth.homes, base.cost - worth.cost];
        if (worth.homes === 0 || saved < SKIP_SAVES) continue;
        const rock = ids.some((id) => draft.cable.get(id) === 'underground' && segment(id).rock);
        const why = homes > 0 ? `${rock ? 'It is solid rock: ' : ''}${plural(homes, 'home')} at ${formatMoney(saved / homes)} each. Our target is ${formatMoney(CPP_TARGET)}.` : `${rock ? 'It is solid rock, and it' : 'It'} adds no homes to this plan.`;
        add({ key: `skip:${name}`, kind: 'skip', pic: rock ? 'rock' : 'stop', text: `Skip ${name}`, why, edit, segments: ids, node: null }, worth, saved - homes * CPP_TARGET);
      }
    }

    // Overhead where storms hit, underground where poles would do.
    const swaps = new Map<string, { to: CableMethod; ids: SegmentId[]; saves: number }>();
    for (const [id, method] of draft.cable) {
      const s = segment(id);
      const to = preferredMethod(state, s);
      if (to === method) continue;
      const key = `${to}:${s.name}`;
      const known = swaps.get(key) ?? { to, ids: [], saves: 0 };
      known.ids.push(id);
      // A street without poles cannot be hung at all.
      known.saves += method === 'aerial' && !s.hasPoles ? MISSING : lifetimeMethodCost(state, s, method) - lifetimeMethodCost(state, s, to);
      swaps.set(key, known);
    }
    for (const [key, { to, ids, saves }] of swaps) {
      if (saves < METHOD_SAVES) continue;
      const { name } = segment(ids[0]!);
      const edit: Edit = { lay: ids.map((id) => [id, to] as const) };
      const stormy = ids.some((id) => exposureBand(segmentExposure(city, id)) === 'exposed');
      add(
        to === 'underground'
          ? { key, kind: 'bury', pic: stormy ? 'storm' : 'ground', text: `Bury ${name}`, why: stormy ? 'Storms hit here often. Underground costs more now and less in repairs.' : 'Underground costs less here over the years.', edit, segments: ids, node: null }
          : { key, kind: 'hang', pic: 'pole', text: `Hang ${name}`, why: 'It has poles and few storms. Aerial does the same job for less.', edit, segments: ids, node: null },
        worthWith(edit),
        saves,
      );
    }
  }

  const count = new Map<NoteKind, number>();
  const chosen: PlanNote[] = [];
  // Two notes about the same street would undo each other.
  const about = new Set<SegmentId>();
  for (const { note } of notes.sort((a, b) => b.score - a.score || (a.note.key < b.note.key ? -1 : 1))) {
    const n = count.get(note.kind) ?? 0;
    if (chosen.length >= MAX_NOTES || n >= MAX_OF_KIND || note.segments.some((id) => about.has(id))) continue;
    count.set(note.kind, n + 1);
    note.segments.forEach((id) => about.add(id));
    chosen.push(note);
  }
  return chosen;
}

/** Whether anything in `draft` has no way to the CO. */
function hasLoose(state: GameState, draft: Draft): boolean {
  const { connectedSegments } = plannedService(penciledIn(state, draft));
  return (
    [...draft.cable.keys()].some((id) => !connectedSegments.has(id)) ||
    draft.cabinets.some((n) => n !== state.city.coNode && !segmentsAtNode(state.city, n).some((id) => connectedSegments.has(id)))
  );
}
