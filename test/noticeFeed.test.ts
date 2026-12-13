import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createNoticeFeed,
  createNotifier,
  MAX_NOTICES,
  NOTICE_MS,
  RELEASE_MIN_MS,
  type NoticeFeed,
} from '../src/ui/noticeFeed.ts';
import { ManualClock } from './helpers/fakes.ts';

/* The plugin's notices are said at the bottom of its sidebar when the sidebar is on screen, and
   are Obsidian's otherwise: Obsidian draws its own at the top right, in front of the sidebar's
   buttons. */

function setup(onScreen = true): { clock: ManualClock; feed: NoticeFeed; messages: () => string[] } {
  const clock = new ManualClock();
  const feed = createNoticeFeed({ clock });
  feed.attach(() => onScreen);
  return { clock, feed, messages: () => feed.getSnapshot().map((n) => n.message) };
}

test('no sidebar on screen: nothing is shown, and the caller is told so', () => {
  const clock = new ManualClock();
  const feed = createNoticeFeed({ clock });
  assert.equal(feed.show('Saved.'), false, 'no sidebar attached');
  feed.attach(() => false);
  assert.equal(feed.show('Saved.'), false, 'a sidebar that is not on screen');
  assert.deepEqual(feed.getSnapshot(), []);
  assert.equal(clock.pending(), 0, 'no clock left running for a notice nobody sees');
});

test('one sidebar on screen among several is enough, and one that throws is not counted', () => {
  const clock = new ManualClock();
  const feed = createNoticeFeed({ clock });
  feed.attach(() => {
    throw new Error('detached');
  });
  feed.attach(() => false);
  assert.equal(feed.show('a'), false);
  feed.attach(() => true);
  assert.equal(feed.show('b'), true);
  assert.deepEqual(
    feed.getSnapshot().map((n) => n.message),
    ['b'],
  );
});

test("a notice lasts Obsidian's four seconds by default, or the time it is given", () => {
  const { clock, feed, messages } = setup();
  assert.equal(NOTICE_MS, 4000, "Obsidian 1.15's Notice: constructor(message, duration = 4000)");
  feed.show('default');
  feed.show('long', 15_000);
  clock.advance(NOTICE_MS - 1);
  assert.deepEqual(messages(), ['default', 'long']);
  clock.advance(1);
  assert.deepEqual(messages(), ['long']);
  clock.advance(15_000 - NOTICE_MS);
  assert.deepEqual(messages(), []);
});

test('0, or anything but a positive number, keeps a notice until it is dismissed, as Obsidian does', () => {
  const { clock, feed, messages } = setup();
  feed.show('zero', 0);
  feed.show('negative', -5);
  feed.show('nan', Number.NaN);
  assert.deepEqual(
    feed.getSnapshot().map((n) => n.sticky),
    [true, true, true],
  );
  clock.advance(60 * 60_000);
  assert.deepEqual(messages(), ['zero', 'negative', 'nan']);
  assert.equal(clock.pending(), 0, 'no clock for a notice that waits for the user');
  const [first] = feed.getSnapshot();
  feed.dismiss(first.id);
  assert.deepEqual(messages(), ['negative', 'nan']);
  feed.dismiss(first.id);
  feed.dismiss(12_345);
  assert.deepEqual(messages(), ['negative', 'nan'], 'dismissing what is gone does nothing');
  feed.show('infinite', Number.POSITIVE_INFINITY);
  assert.equal(feed.getSnapshot().at(-1)?.sticky, true, 'never a timer of Infinity, which a browser fires at once');
});

test('the same words again make one notice, with its clock started again', () => {
  const { clock, feed, messages } = setup();
  feed.show('Stop the recording first.');
  feed.show('other');
  clock.advance(NOTICE_MS - 1000);
  feed.show('Stop the recording first.');
  assert.deepEqual(messages(), ['other', 'Stop the recording first.'], 'moved to the end, not doubled');
  clock.advance(1000);
  assert.deepEqual(messages(), ['Stop the recording first.']);
  clock.advance(NOTICE_MS - 1000);
  assert.deepEqual(messages(), []);
  assert.equal(clock.pending(), 0, 'the replaced notice left no timer behind');
});

test('at most three at once: the oldest that would go by itself gives way first', () => {
  const { clock, feed, messages } = setup();
  assert.equal(MAX_NOTICES, 3);
  feed.show('sticky', 0);
  feed.show('one');
  feed.show('two');
  feed.show('three');
  assert.deepEqual(messages(), ['sticky', 'two', 'three']);
  feed.show('sticky 2', 0);
  feed.show('sticky 3', 0);
  assert.deepEqual(messages(), ['sticky', 'sticky 2', 'sticky 3']);
  feed.show('sticky 4', 0);
  assert.deepEqual(messages(), ['sticky 2', 'sticky 3', 'sticky 4'], 'all waiting for the user: the oldest goes');
  assert.equal(clock.pending(), 0, 'the notices pushed out took their timers with them');
});

test('a new notice is never the one pushed out, even among notices that wait for the user', () => {
  const clock = new ManualClock();
  const feed = createNoticeFeed({ clock });
  feed.attach(() => true);
  const fallback: string[] = [];
  const notify = createNotifier(feed, (message) => fallback.push(message));
  feed.show('s1', 0);
  feed.show('s2', 0);
  feed.show('s3', 0);
  notify('The companion note could not be saved.');
  assert.deepEqual(
    feed.getSnapshot().map((n) => n.message),
    ['s2', 's3', 'The companion note could not be saved.'],
  );
  assert.deepEqual(fallback, [], 'shown in the sidebar, so not said twice');
});

test('ids are new for every notice, so a dismissal never hits the one that replaced it', () => {
  const { feed } = setup();
  feed.show('same', 0);
  const first = feed.getSnapshot()[0].id;
  feed.show('same', 0);
  const second = feed.getSnapshot()[0].id;
  assert.notEqual(first, second);
  feed.dismiss(first);
  assert.equal(feed.getSnapshot().length, 1);
});

test('the clocks stop while the notices are read, and leave at least a moment once the reader goes', () => {
  const { clock, feed, messages } = setup();
  feed.show('a');
  clock.advance(NOTICE_MS - 200);
  feed.hold();
  clock.advance(60_000);
  assert.deepEqual(messages(), ['a'], 'held');
  feed.show('added while held');
  clock.advance(60_000);
  assert.deepEqual(messages(), ['a', 'added while held']);
  feed.release();
  clock.advance(RELEASE_MIN_MS - 1);
  assert.deepEqual(messages(), ['a', 'added while held'], '200 ms were left: given the minimum instead');
  clock.advance(1);
  assert.deepEqual(messages(), ['added while held']);
  clock.advance(NOTICE_MS - RELEASE_MIN_MS);
  assert.deepEqual(messages(), [], 'the one added while held had its whole time');
});

test('a notice given its own time keeps to it, read or not: the time is a deadline for its caller', () => {
  const { clock, feed, messages } = setup();
  // The notice that a second press discards a meeting: 15 s, as long as the second press does.
  feed.show('press End again to discard', 15_000);
  clock.advance(2000);
  feed.hold();
  clock.advance(12_999);
  assert.deepEqual(messages(), ['press End again to discard']);
  clock.advance(1);
  assert.deepEqual(messages(), [], 'gone at 15 s although the pointer is on it');
  feed.show('added while held', 15_000);
  clock.advance(15_000);
  assert.deepEqual(messages(), [], 'one shown during a hold keeps its time too');
  feed.release();
  assert.equal(clock.pending(), 0);
});

test('hold and release are idempotent', () => {
  const { clock, feed, messages } = setup();
  feed.show('a');
  feed.hold();
  feed.hold();
  feed.release();
  feed.release();
  clock.advance(NOTICE_MS);
  assert.deepEqual(messages(), []);
  assert.equal(clock.pending(), 0);
});

test('the snapshot is the same array until a notice comes or goes', () => {
  const { clock, feed } = setup();
  const empty = feed.getSnapshot();
  assert.equal(feed.getSnapshot(), empty);
  feed.show('a');
  const one = feed.getSnapshot();
  assert.notEqual(one, empty);
  feed.hold();
  feed.release();
  assert.equal(feed.getSnapshot(), one, 'holding changes nothing on screen');
  clock.advance(NOTICE_MS);
  assert.notEqual(feed.getSnapshot(), one);
});

test('listeners hear every change and can leave; one that throws does not stop the others', () => {
  const { feed } = setup();
  let heard = 0;
  const leaveBroken = feed.subscribe(() => {
    throw new Error('broken listener');
  });
  const leave = feed.subscribe(() => {
    heard += 1;
  });
  const logged = console.error;
  console.error = () => {};
  try {
    feed.show('a', 0);
    feed.dismiss(feed.getSnapshot()[0].id);
  } finally {
    console.error = logged;
  }
  assert.equal(heard, 2);
  leaveBroken();
  leave();
  feed.show('b');
  assert.equal(heard, 2);
});

test('the last sidebar closed takes its notices with it; the next one starts empty', () => {
  const clock = new ManualClock();
  const feed = createNoticeFeed({ clock });
  const detach = feed.attach(() => true);
  feed.show('a');
  feed.show('b', 0);
  feed.hold();
  detach();
  detach();
  assert.deepEqual(feed.getSnapshot(), []);
  assert.equal(clock.pending(), 0);
  assert.equal(feed.show('c'), false, 'no sidebar any more');
  feed.attach(() => true);
  feed.show('d');
  clock.advance(NOTICE_MS);
  assert.deepEqual(feed.getSnapshot(), [], 'not held any more: the hold went with the sidebar');
});

test('closing one of two sidebars keeps the notices for the other', () => {
  const clock = new ManualClock();
  const feed = createNoticeFeed({ clock });
  const first = feed.attach(() => true);
  feed.attach(() => true);
  feed.show('a', 0);
  first();
  assert.equal(feed.getSnapshot().length, 1);
});

test('once disposed, nothing is shown, no clock runs and nothing is attached', () => {
  const { clock, feed } = setup();
  feed.show('a');
  feed.show('b', 0);
  let heard = 0;
  feed.subscribe(() => {
    heard += 1;
  });
  feed.dispose();
  assert.equal(heard, 1, 'told that the notices went');
  assert.deepEqual(feed.getSnapshot(), []);
  assert.equal(clock.pending(), 0);
  assert.equal(feed.show('c'), false);
  feed.attach(() => true)();
  assert.equal(feed.show('d'), false);
  feed.hold();
  feed.release();
  feed.dispose();
  assert.equal(clock.pending(), 0);
});

test('the notifier says it in the sidebar when it can, and as an Obsidian notice otherwise', () => {
  const clock = new ManualClock();
  const feed = createNoticeFeed({ clock });
  const fallback: Array<[string, number | undefined]> = [];
  const notify = createNotifier(feed, (message, ms) => fallback.push([message, ms]));
  notify('no sidebar', 0);
  assert.deepEqual(fallback, [['no sidebar', 0]], 'given as it came, duration included');
  feed.attach(() => true);
  notify('in the sidebar', 15_000);
  assert.deepEqual(fallback, [['no sidebar', 0]]);
  assert.deepEqual(
    feed.getSnapshot().map((n) => n.message),
    ['in the sidebar'],
  );
});

test('a feed that throws still gets the notice said, by Obsidian', () => {
  const fallback: string[] = [];
  const logged = console.error;
  console.error = () => {};
  try {
    const notify = createNotifier(
      {
        show() {
          throw new Error('broken');
        },
      },
      (message) => fallback.push(message),
    );
    notify('said anyway');
  } finally {
    console.error = logged;
  }
  assert.deepEqual(fallback, ['said anyway']);
});
