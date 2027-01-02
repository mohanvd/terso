import { create } from 'zustand';
import { usePlayerStore } from './playerStore';
import { readSaved, save } from './storage';

/* Kept under the name it had when music shared it. What was saved there was
   nearly always chosen for something being watched, so it stays with that. */
const USUAL = 'cadence-speed';
const MUSIC = 'cadence-music-speed';
const COURSES = 'cadence-course-speeds';

const isSpeed = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

function savedSpeed(key: string): number {
  const saved = readSaved(key);
  return isSpeed(saved) ? saved : 1;
}

function savedCourses(): Record<string, number> {
  const saved = readSaved(COURSES);
  if (typeof saved !== 'object' || saved === null) return {};
  return Object.fromEntries(Object.entries(saved).filter(([, speed]) => isSpeed(speed)));
}

/** What is playing, as far as its speed goes. */
export type Pace = { kind: 'music' } | { kind: 'video'; course: string | null };

interface SpeedState {
  /** The speed of every video that is not in a course. */
  usual: number;
  /** The speed of music. */
  music: number;
  /** The speed of each course that was given one of its own. */
  courses: Record<string, number>;
  playing: Pace;
}

/**
 * How fast things play, kept from one launch to the next.
 *
 * Music and video each have their own: an hour's lecture at twice the speed is
 * no reason to hear a song that way after. A course keeps one as well, because
 * it belongs to a lecturer and not to the viewer.
 */
export const useSpeedStore = create<SpeedState>(() => ({
  usual: savedSpeed(USUAL),
  music: savedSpeed(MUSIC),
  courses: savedCourses(),
  playing: { kind: 'video', course: null },
}));

const videoSpeed = ({ courses, usual }: SpeedState, course: string | null): number =>
  (course ? courses[course] : undefined) ?? usual;

const speedNow = (state: SpeedState): number =>
  state.playing.kind === 'music' ? state.music : videoSpeed(state, state.playing.course);

/** The speed a video will play at, by the course it is in. */
export const useSpeedIn = (course: string | null): number =>
  useSpeedStore((state) => videoSpeed(state, course));

/**
 * Go on to something else, and play it at the speed that belongs to it.
 *
 * Before it is opened: every engine is given the player's speed as it starts.
 */
export function enterPace(playing: Pace): void {
  useSpeedStore.setState({ playing });
  usePlayerStore.getState().setRate(speedNow(useSpeedStore.getState()));
}

/** Start at the saved speed, and keep every change to it. */
export function followSpeed(): () => void {
  usePlayerStore.getState().setRate(speedNow(useSpeedStore.getState()));
  return usePlayerStore.subscribe(({ rate }, before) => {
    const state = useSpeedStore.getState();
    // Changed by going on to something else, and not by anybody.
    if (rate === before.rate || rate === speedNow(state)) return;
    const { playing } = state;
    if (playing.kind === 'music') {
      useSpeedStore.setState({ music: rate });
      save(MUSIC, rate);
    } else if (playing.course) {
      const courses = { ...state.courses, [playing.course]: rate };
      useSpeedStore.setState({ courses });
      save(COURSES, courses);
    } else {
      useSpeedStore.setState({ usual: rate });
      save(USUAL, rate);
    }
  });
}
