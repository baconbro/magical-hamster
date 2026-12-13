import type { Clock } from '../types.ts';

/* The plugin's notices, said inside its sidebar while the sidebar is on screen.

   Obsidian draws its notices in a column at the top right of the window, which is where the
   sidebar's header is: a notice there covers the button just pressed (Record, Stop, End). The
   sidebar has a place of its own for them instead, at its bottom, where they take room rather
   than cover anything. When no sidebar is on screen (closed, collapsed, behind another tab,
   under a modal) `show` answers false and the caller shows Obsidian's notice, as before: a
   notice is never lost for want of a sidebar. Pure apart from the clock, so it is tested in Node.

   A notice with the usual duration stays while the pointer or the focus is on it. One given a
   duration of its own keeps to it: that time means something to the caller (the notice that a
   second press discards a meeting lasts exactly as long as the second press does). */

/** Obsidian's own default (its Notice, 1.15), so that a notice lasts as long in the sidebar as outside it. */
export const NOTICE_MS = 4000;
/** More would push the tab's content off the sidebar; the oldest give way. */
export const MAX_NOTICES = 3;
/** Left to a notice when the pointer leaves the column, so that it does not vanish under it. */
export const RELEASE_MIN_MS = 1500;

export interface NoticeItem {
  readonly id: number;
  readonly message: string;
  /** Stays until dismissed: `ms` 0, as Obsidian's Notice takes it. */
  readonly sticky: boolean;
}

export interface NoticeFeed {
  /**
   * Shows `message` in the sidebar: for the usual time without `ms`, for exactly `ms` with one,
   * until dismissed with 0 (or anything but a positive number, as Obsidian's Notice takes it).
   * False when no sidebar is on screen: the caller shows it some other way.
   */
  show(message: string, ms?: number): boolean;
  dismiss(id: number): void;
  /** Stops the clocks of the notices with the usual time while the user reads (the pointer or the focus is on them). */
  hold(): void;
  release(): void;
  /** A mounted sidebar, and how to tell whether it is on screen. The returned function takes it back. */
  attach(onScreen: () => boolean): () => void;
  subscribe(listener: () => void): () => void;
  /** The notices on screen, oldest first. The same array until one comes or goes. */
  getSnapshot(): readonly NoticeItem[];
  /** The plugin is unloading: every clock stops, and nothing is shown any more. */
  dispose(): void;
}

interface Entry {
  item: NoticeItem;
  /** The usual time, which a reader may stretch; a time of the caller's own is a deadline. */
  pausable: boolean;
  timer: unknown;
  /** When the clock runs. */
  deadline: number | null;
  /** What is left while it is held. */
  left: number | null;
}

type TimerClock = Pick<Clock, 'now' | 'setTimeout' | 'clearTimeout'>;

/** How long a notice stays, by Obsidian's rules: the default without a time, and anything but a positive number keeps it. */
function durationOf(ms: number | undefined): { ms: number; pausable: boolean } {
  if (ms === undefined) return { ms: NOTICE_MS, pausable: true };
  if (!Number.isFinite(ms) || ms <= 0) return { ms: 0, pausable: false };
  return { ms, pausable: false };
}

export function createNoticeFeed(deps: { clock: TimerClock }): NoticeFeed {
  const { clock } = deps;
  const surfaces = new Set<() => boolean>();
  const listeners = new Set<() => void>();
  let entries: Entry[] = [];
  let snapshot: readonly NoticeItem[] = [];
  let nextId = 1;
  let held = false;
  let disposed = false;

  const emit = (): void => {
    snapshot = entries.map((e) => e.item);
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        console.error('Magical Hamster: a notice listener failed', error);
      }
    }
  };

  const stop = (entry: Entry): void => {
    if (entry.timer !== null) clock.clearTimeout(entry.timer);
    entry.timer = null;
    entry.deadline = null;
  };

  const run = (entry: Entry, ms: number): void => {
    stop(entry);
    entry.left = null;
    entry.deadline = clock.now() + ms;
    entry.timer = clock.setTimeout(() => {
      entry.timer = null;
      remove(entry);
    }, ms);
  };

  const remove = (entry: Entry): void => {
    if (!entries.includes(entry)) return;
    stop(entry);
    entries = entries.filter((e) => e !== entry);
    emit();
  };

  const clear = (): void => {
    for (const entry of entries) stop(entry);
    entries = [];
    held = false;
    emit();
  };

  const onScreen = (): boolean => {
    for (const surface of surfaces) {
      try {
        if (surface()) return true;
      } catch {
        // A sidebar that cannot say is not counted on: Obsidian's notice is shown instead.
      }
    }
    return false;
  };

  return {
    show(message, ms) {
      if (disposed || !onScreen()) return false;
      const { ms: duration, pausable } = durationOf(ms);
      // The same words again: one notice, its clock started again, rather than two alike.
      for (const same of entries.filter((e) => e.item.message === message)) stop(same);
      entries = entries.filter((e) => e.item.message !== message);

      const entry: Entry = {
        item: { id: nextId++, message, sticky: duration === 0 },
        pausable,
        timer: null,
        deadline: null,
        left: null,
      };
      if (duration > 0) {
        if (held && pausable) entry.left = duration;
        else run(entry, duration);
      }
      entries = [...entries, entry];

      while (entries.length > MAX_NOTICES) {
        /* Among those already there (the new one is what the user is to read): the oldest that
           would go by itself gives way first, a notice that waits for the user last. */
        const older = entries.filter((e) => e !== entry);
        const victim = older.find((e) => !e.item.sticky) ?? older[0];
        stop(victim);
        entries = entries.filter((e) => e !== victim);
      }
      emit();
      return true;
    },

    dismiss(id) {
      const entry = entries.find((e) => e.item.id === id);
      if (entry) remove(entry);
    },

    hold() {
      if (held || disposed) return;
      held = true;
      const now = clock.now();
      for (const entry of entries) {
        if (!entry.pausable || entry.deadline === null) continue;
        const left = Math.max(0, entry.deadline - now);
        stop(entry);
        entry.left = left;
      }
    },

    release() {
      if (!held) return;
      held = false;
      if (disposed) return;
      for (const entry of entries) {
        if (entry.left !== null) run(entry, Math.max(entry.left, RELEASE_MIN_MS));
      }
    },

    attach(surface) {
      if (disposed) return () => {};
      surfaces.add(surface);
      let attached = true;
      return () => {
        if (!attached) return;
        attached = false;
        surfaces.delete(surface);
        // The last sidebar closed: what it said goes with it, rather than coming back on reopening.
        if (surfaces.size === 0 && entries.length > 0) clear();
        else if (surfaces.size === 0) held = false;
      };
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    getSnapshot() {
      return snapshot;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      surfaces.clear();
      clear();
      listeners.clear();
    },
  };
}

/**
 * The notice function the plugin hands around: the sidebar when one is on screen, Obsidian's
 * notice otherwise. `fallback` gets the message as it was given.
 */
export function createNotifier(
  feed: Pick<NoticeFeed, 'show'>,
  fallback: (message: string, ms?: number) => void,
): (message: string, ms?: number) => void {
  return (message, ms) => {
    let shown = false;
    try {
      shown = feed.show(message, ms);
    } catch (error) {
      console.error('Magical Hamster: the sidebar could not show a notice', error);
    }
    if (!shown) fallback(message, ms);
  };
}
