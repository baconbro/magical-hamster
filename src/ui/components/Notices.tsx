import clsx from 'clsx';
import { Info, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useSyncExternalStore, type FocusEvent, type RefObject } from 'react';
import type { NoticeFeed, NoticeItem } from '../noticeFeed.ts';
import { useUiHost } from '../context.tsx';
import { IconButton } from './ui.tsx';

const NONE: readonly NoticeItem[] = [];
const noSubscribe = (): (() => void) => () => {};

/**
 * The plugin's notices, at the bottom of the sidebar (see noticeFeed.ts). In the flow of the
 * column, not over it: they shorten the tab above them and cover none of its buttons. At most
 * 40% of the sidebar, scrolling beyond, with the newest in view: a short leaf keeps its tab.
 *
 * A polite live region that stays in the page when it is empty, so that a screen reader hears
 * what is added; not `role="status"`, which is atomic and would read every notice again, each
 * with its button, whenever one comes. `data-mh-notices` tells the view that the list is drawn:
 * a sidebar showing its error box instead counts as no sidebar, and Obsidian says the notice.
 */
export function Notices() {
  const feed = useUiHost().notices;
  const subscribe = useCallback((listener: () => void) => (feed ? feed.subscribe(listener) : noSubscribe()), [feed]);
  const items = useSyncExternalStore(
    subscribe,
    () => feed?.getSnapshot() ?? NONE,
    () => feed?.getSnapshot() ?? NONE,
  );
  const ref = useRef<HTMLDivElement>(null);
  const reading = useReading(feed, ref, items);
  const newest = items.at(-1)?.id;
  useEffect(() => {
    const el = ref.current;
    if (el && newest !== undefined) el.scrollTop = el.scrollHeight;
  }, [newest]);

  if (!feed) return null;
  return (
    <div
      ref={ref}
      data-mh-notices=""
      aria-live="polite"
      aria-relevant="additions"
      className={clsx(
        'relative flex max-h-[40%] shrink-0 flex-col gap-1.5 overflow-y-auto px-3',
        items.length > 0 && 'border-t border-line py-2',
      )}
      onPointerEnter={reading.pointerIn}
      onPointerLeave={reading.pointerOut}
      onFocus={reading.focusIn}
      onBlur={reading.focusOut}
    >
      {items.map((item) => (
        <div
          key={item.id}
          className="mh-fade flex items-start gap-2 rounded-md border border-line bg-surface-alt px-2 py-1.5 text-xs leading-snug text-ink"
        >
          <Info aria-hidden="true" className="mt-px size-3.5 shrink-0 text-muted" />
          <p className="min-w-0 flex-1 break-words select-text">{item.message}</p>
          <IconButton icon={X} label="Dismiss notice" onClick={() => feed.dismiss(item.id)} className="-my-1 -mr-1" />
        </div>
      ))}
    </div>
  );
}

/* The clocks stop while the pointer or the focus is on the notices, and start again when both
   have left: a notice being read, or whose button is about to be pressed, stays. */
function useReading(feed: NoticeFeed | undefined, ref: RefObject<HTMLDivElement | null>, items: readonly NoticeItem[]) {
  const pointer = useRef(false);
  const focus = useRef(false);
  const holding = useRef(false);

  const sync = useCallback(() => {
    if (!feed) return;
    const want = pointer.current || focus.current;
    if (want === holding.current) return;
    holding.current = want;
    if (want) feed.hold();
    else feed.release();
  }, [feed]);

  /* A notice dismissed takes its focused button with it, and the browser may say nothing of the
     focus it lost. With none left, the column is gone from under the pointer too, without a
     pointer event: what holds the clocks is read again from the page each time the list changes. */
  useEffect(() => {
    const el = ref.current;
    if (items.length === 0) pointer.current = false;
    focus.current = el !== null && el.contains(el.ownerDocument.activeElement);
    sync();
  }, [items, ref, sync]);

  // Taken off screen while held (the sidebar closed under the pointer): the clocks must not stay stopped.
  useEffect(
    () => () => {
      if (holding.current) feed?.release();
      holding.current = false;
      pointer.current = false;
      focus.current = false;
    },
    [feed],
  );

  return {
    pointerIn: () => {
      pointer.current = true;
      sync();
    },
    pointerOut: () => {
      pointer.current = false;
      sync();
    },
    focusIn: () => {
      focus.current = true;
      sync();
    },
    focusOut: (event: FocusEvent<HTMLDivElement>) => {
      // Focus moving from one notice's button to another's stays inside.
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      focus.current = false;
      sync();
    },
  };
}
