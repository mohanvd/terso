import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { container, page, until } from '../test/page.ts';

// As an older Terso left it, when there was one speed for everything.
localStorage.setItem('cadence-speed', '2');
localStorage.setItem('cadence-course-speeds', JSON.stringify({ 'd:\\physics': 1.5 }));

const { shell } = await import('../test/desktop.ts');
const { usePlayerStore } = await import('./playerStore.ts');
const { useSettings } = await import('./settingsStore.ts');
const { enterPace, followSpeed, useSpeedStore } = await import('./speedStore.ts');

const rate = () => usePlayerStore.getState().rate;
const choose = (speed: number) => usePlayerStore.getState().setRate(speed);
const saved = (key: string) => JSON.parse(localStorage.getItem(key) ?? 'null') as unknown;

const MUSIC = { kind: 'music' } as const;
const FILM = { kind: 'video', course: null } as const;
const LESSON = { kind: 'video', course: 'd:\\physics' } as const;

followSpeed();
afterEach(() => usePlayerStore.getState().closeSource());

test('the speed saved before music had its own stays with video', () => {
  enterPace(MUSIC);
  assert.equal(rate(), 1);
  enterPace(FILM);
  assert.equal(rate(), 2);
  enterPace(LESSON);
  assert.equal(rate(), 1.5);
  // Only going from one to another has changed nothing that is kept.
  assert.equal(saved('cadence-speed'), 2);
  assert.equal(saved('cadence-music-speed'), null);
});

test('a speed chosen for one is not heard in the other', () => {
  enterPace(FILM);
  choose(1.75);
  enterPace(MUSIC);
  assert.equal(rate(), 1);
  choose(1.25);
  enterPace(FILM);
  assert.equal(rate(), 1.75);
  enterPace(LESSON);
  choose(3);
  enterPace(FILM);
  assert.equal(rate(), 1.75);
  enterPace(MUSIC);
  assert.equal(rate(), 1.25);
  assert.deepEqual(
    [saved('cadence-speed'), saved('cadence-music-speed'), saved('cadence-course-speeds')],
    [1.75, 1.25, { 'd:\\physics': 3 }],
  );
});

test('a speed can be put back to normal', () => {
  enterPace(MUSIC);
  choose(1);
  enterPace(FILM);
  enterPace(MUSIC);
  assert.equal(rate(), 1);
  assert.equal(useSpeedStore.getState().music, 1);
});

test('each file is opened at the speed of its own kind', async () => {
  useSettings.getState().set({ newEngine: false });
  shell.probe = null;
  page.onFile = () => {};
  const open = async (name: string) => {
    const before = page.videos.length;
    await usePlayerStore.getState().openSource({ kind: 'path', path: `D:\\${name}`, name }, container);
    await until('the element', () => page.videos.length > before && page.videos.at(-1)!.src !== '');
    return page.videos.at(-1)!.playbackRate;
  };
  enterPace(FILM);
  choose(2);
  assert.equal(await open('Lecture.mp4'), 2);
  enterPace(MUSIC);
  assert.equal(await open('Song.mp3'), 1);
  enterPace(FILM);
  assert.equal(await open('Lecture.mp4'), 2);
});

test('libmpv is given the speed of what it opens', async () => {
  useSettings.getState().set({ newEngine: true });
  shell.refuses = null;
  shell.probe = { streams: [{ index: 0, codec_type: 'video', codec_name: 'h264' }], format: { duration: '3600' } };
  const open = async (name: string) => {
    await usePlayerStore.getState().openSource({ kind: 'path', path: `D:\\${name}`, name }, container);
    return shell.opening?.rate;
  };
  enterPace(FILM);
  choose(1.5);
  assert.equal(await open('Film.mkv'), 1.5);
  enterPace(LESSON);
  assert.equal(await open('Lesson.mkv'), 3);
});
