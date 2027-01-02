import assert from 'node:assert/strict';
import test from 'node:test';
import { lineAt, readLyrics } from './lyrics.ts';

test('lines come in the order they are sung, however they are written', () => {
  const { timed, lines } = readLyrics(
    '\uFEFF[ar:Harbour Static]\r\n[length: 04:45]\r\n[00:12.50]Second\r\n[0:02]First\r\n[00:20:25][01:05.125]Chorus\r\n',
  );
  assert.equal(timed, true);
  assert.deepEqual(lines, [
    { at: 2, text: 'First' },
    { at: 12.5, text: 'Second' },
    { at: 20.25, text: 'Chorus' },
    { at: 65.125, text: 'Chorus' },
  ]);
});

test('the times of single words are not words', () => {
  assert.deepEqual(readLyrics('[00:01.00]<00:01.00>Low <00:01.40>tide').lines, [{ at: 1, text: 'Low tide' }]);
});

test('an offset moves every line, and none before the start', () => {
  const { lines } = readLyrics('[offset:+500]\n[00:00.20]One\n[00:03.00]Two');
  assert.deepEqual(lines.map((line) => line.at), [0, 2.5]);
});

test('a line and its translation stay together', () => {
  assert.deepEqual(readLyrics('[00:04.00]The tide\n[00:04.00]المد\n[00:08.00]Out').lines, [
    { at: 4, text: 'The tide\nالمد' },
    { at: 8, text: 'Out' },
  ]);
});

test('a long silence is a line of its own and a breath is not', () => {
  const { lines } = readLyrics('[00:00.00]\n[00:05.00]One\n[00:07.00]\n[00:09.00]Two\n[00:11.00]\n[00:30.00]Three\n[00:40.00]');
  assert.deepEqual(lines.map(({ at, text }) => [at, text]), [
    [5, 'One'],
    [9, 'Two'],
    [11, ''],
    [30, 'Three'],
  ]);
});

test('words without times are verses', () => {
  const { timed, lines } = readLyrics('\n\nOne\nTwo\n\n\n\nThree\n\n');
  assert.equal(timed, false);
  assert.deepEqual(lines.map((line) => line.text), ['One', 'Two', '', 'Three']);
});

test('a file with nothing sung in it has no lines', () => {
  assert.deepEqual(readLyrics('[ar:Somebody]\n[00:00.00]\n'), { timed: false, lines: [] });
});

test('the line being sung is the last one to have started', () => {
  const { lines } = readLyrics('[00:05.00]One\n[00:10.00]Two\n[00:15.00]Three');
  assert.equal(lineAt(lines, 0), -1);
  assert.equal(lineAt(lines, 4.9), 0);
  assert.equal(lineAt(lines, 9), 0);
  assert.equal(lineAt(lines, 10), 1);
  assert.equal(lineAt(lines, 300), 2);
  assert.equal(lineAt([], 3), -1);
});
