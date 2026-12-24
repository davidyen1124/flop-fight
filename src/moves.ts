/** Seconds from button down to extension, then active time and return to guard. */
export const moves = {
  bag:   { tank: [0.16, 0.22, 0.24], noodle: [0.14, 0.21, 0.21] },
  jab:   { tank: [0.042, 0.135, 0.12], noodle: [0.025, 0.115, 0.095] },
  cross: { tank: [0.085, 0.165, 0.17], noodle: [0.060, 0.145, 0.14] },
  kick:  { tank: [0.125, 0.20, 0.20],  noodle: [0.095, 0.18, 0.16] },
  hay:   { tank: [0.42, 0.24, 0.31],   noodle: [0.36, 0.22, 0.28] },
} as const;
export type AttackKind = keyof typeof moves;
export type Stunt = 'hop' | 'flop' | 'pass';
export type Action = AttackKind | Stunt;

export const keys: Record<string, Action> = {
  b: 'bag', v: 'pass',
  w: 'hop', arrowup: 'hop', s: 'flop', arrowdown: 'flop',
  j: 'jab', z: 'jab', i: 'cross', k: 'kick', x: 'kick',
  l: 'hay', c: 'hay', u: 'hop', ' ': 'hop', o: 'flop',
};
