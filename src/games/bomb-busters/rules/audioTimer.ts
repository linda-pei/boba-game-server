import type { MissionRule } from "./types";

/**
 * Missions 19, 30, 42: the mission's audio track is the timer. It's linked from the publisher's
 * CDN (not copied into the repo). It waits until someone starts it for everyone; then every
 * player's audio joins in. When it ends before the bomb is defused, the mission is lost (reported
 * by a listening client).
 *
 * The track position is shared: `startedAt` is when position 0 would have played, so every client
 * plays from `now - startedAt`. Anyone can pause it for the whole team; `pausedAt` then holds the
 * position (ms into the track) everyone stops at, and resuming moves `startedAt` past the pause.
 */
export interface AudioTimerState {
  startedAt: number | null;
  pausedAt?: number | null;
}
type Params = { url: string };

/** Where the team is in the track, in seconds, or null before it starts. */
export function audioPosition(state: AudioTimerState, now: number): number | null {
  if (state.startedAt === null) return null;
  return Math.max(0, (state.pausedAt ?? now - state.startedAt) / 1000);
}

export function isAudioPaused(state: AudioTimerState): boolean {
  return state.startedAt !== null && state.pausedAt != null;
}

export function startAudio(state: AudioTimerState, now: number): AudioTimerState {
  if (state.startedAt !== null) return state;
  return { startedAt: now, pausedAt: null };
}

export function pauseAudio(state: AudioTimerState, now: number): AudioTimerState {
  if (state.startedAt === null) throw new Error("The audio hasn't started yet.");
  if (isAudioPaused(state)) return state;
  return { ...state, pausedAt: Math.max(0, now - state.startedAt) };
}

export function resumeAudio(state: AudioTimerState, now: number): AudioTimerState {
  if (state.startedAt === null || state.pausedAt == null) return state;
  return { startedAt: now - state.pausedAt, pausedAt: null };
}

export const audioTimer: MissionRule<Params, AudioTimerState> = {
  id: "audioTimer",
  describe: () => "The mission audio is your timer: start it for everyone, then defuse the bomb before it ends. Anyone can pause it for everyone.",
  setup: (built) => ({ built, state: { startedAt: null, pausedAt: null } }),
};
