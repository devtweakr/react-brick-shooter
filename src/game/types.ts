export type Side = 'top' | 'bottom' | 'left' | 'right';

export type GameMode = 'strategy' | 'arcade';

export type GamePhase =
  | 'TITLE_MENU'
  | 'PLAYING'
  | 'PAUSED'
  | 'LEVEL_CLEAR'
  | 'GAME_OVER';

export type BrickKind = 'normal' | 'bomb' | 'stone';

export type BrickDirection = 'up' | 'down' | 'left' | 'right';

export interface BrickCell {
  color: number; // 0..9 brick palette color index (normal, bomb, stone)
  kind: BrickKind;
  dir?: BrickDirection;
  counter?: number; // 1..3 countdown for bomb blocks
}

export interface HudState {
  mode: GameMode;
  phase: GamePhase;
  score: number;
  bestScore: number;
  highestLevel: number;
  cleared: number;
  level: number;
  boardSize: number;
  colorCount: number;
  bricksRemaining: number;
  undoCount: number;
  randomizeQueuesOnUndo: boolean;
  randomizeQueuesOnResize: boolean;
  modifyOuterBricksOnResize: boolean;
  arcadePressure: number; // 0..1 progress until next auto-shot
  lastCombo: number;
  levelFlashId: number;
}

export interface HighScoreStore {
  strategy: { bestScore: number; highestLevel: number };
  arcade: { bestScore: number; highestLevel: number };
}

export interface GameSnapshot {
  board: (BrickCell | null)[][];
  queues: Record<Side, BrickCell[][]>;
  shotSide: Side;
  shotLane: number;
  score: number;
  cleared: number;
  shotsSinceBomb: number;
}

export interface SavedGameState {
  version: 1;
  mode: GameMode;
  phase: GamePhase;
  boardSize: number;
  colorCount: number;
  level: number;
  score: number;
  cleared: number;
  targetsTotal?: number;
  targetsRemaining?: number;
  lastCombo: number;
  shotsSinceBomb: number;
  arcadeTimer: number;
  randomizeQueuesOnUndo: boolean;
  randomizeQueuesOnResize: boolean;
  modifyOuterBricksOnResize: boolean;
  board: (BrickCell | null)[][];
  queues: Record<Side, BrickCell[][]>;
  history: GameSnapshot[];
}

export interface SavedGameSlot {
  id: string;
  name: string;
  savedAt: number;
  state: SavedGameState;
}
