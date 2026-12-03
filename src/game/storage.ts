import type {
  BrickCell,
  BrickDirection,
  GameMode,
  GamePhase,
  GameSnapshot,
  HighScoreStore,
  SavedGameSlot,
  SavedGameState,
  Side,
} from './types';

const STORAGE_KEY = 'brickshooter_highscores_v1';
const SAVED_GAMES_KEY = 'brickshooter_saves_v1';
const LAST_GAME_KEY = 'brickshooter_last_game_v1';
const PREFS_KEY = 'brickshooter_prefs_v1';
const MAX_SAVED_SLOTS = 20;

export interface UserPrefs {
  soundVolume: number;
}

const DEFAULT_STORE: HighScoreStore = {
  strategy: { bestScore: 0, highestLevel: 1 },
  arcade: { bestScore: 0, highestLevel: 1 },
};

export function loadHighScores(): HighScoreStore {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STORE);
    const parsed = JSON.parse(raw) as Partial<HighScoreStore>;
    return {
      strategy: {
        bestScore: Number(parsed.strategy?.bestScore) || 0,
        highestLevel: Math.max(1, Number(parsed.strategy?.highestLevel) || 1),
      },
      arcade: {
        bestScore: Number(parsed.arcade?.bestScore) || 0,
        highestLevel: Math.max(1, Number(parsed.arcade?.highestLevel) || 1),
      },
    };
  } catch {
    return structuredClone(DEFAULT_STORE);
  }
}

export function recordHighScore(
  mode: GameMode,
  score: number,
  level: number,
): HighScoreStore {
  const store = loadHighScores();
  const entry = store[mode];
  let changed = false;
  if (score > entry.bestScore) {
    entry.bestScore = score;
    changed = true;
  }
  if (level > entry.highestLevel) {
    entry.highestLevel = level;
    changed = true;
  }
  if (changed) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch {
      // Ignore storage quota errors in restricted frames
    }
  }
  return store;
}

function isValidDir(value: unknown): value is BrickDirection {
  return value === 'up' || value === 'down' || value === 'left' || value === 'right';
}

function sideToDir(side: Side): BrickDirection {
  if (side === 'top') return 'down';
  if (side === 'bottom') return 'up';
  if (side === 'left') return 'right';
  return 'left';
}

function isBrickCell(value: unknown): value is BrickCell {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  const validKinds = ['normal', 'bomb', 'stone', 'target'];
  const validDir = v.dir === undefined || isValidDir(v.dir);
  const validCounter =
    v.counter === undefined ||
    (typeof v.counter === 'number' &&
      Number.isInteger(v.counter) &&
      v.counter >= 1 &&
      v.counter <= 3);
  return (
    typeof v.color === 'number' &&
    Number.isInteger(v.color) &&
    v.color >= -2 &&
    v.color <= 9 &&
    typeof v.kind === 'string' &&
    validKinds.includes(v.kind) &&
    validDir &&
    validCounter
  );
}

function cloneBrick(cell: BrickCell): BrickCell {
  const counter =
    typeof cell.counter === 'number' && cell.counter >= 1 && cell.counter <= 3
      ? cell.counter
      : undefined;
  if (cell.kind === 'bomb') {
    return {
      color: cell.color >= 0 ? cell.color : 0,
      kind: 'bomb',
      counter: counter ?? 1,
    };
  }
  if (cell.kind === 'stone') {
    return {
      color: cell.color >= 0 ? cell.color : 0,
      kind: 'stone',
      counter: counter ?? 1,
    };
  }
  return cell.dir
    ? { color: cell.color, kind: 'normal', dir: cell.dir }
    : { color: cell.color, kind: 'normal' };
}

function validateBoard(raw: unknown, boardSize: number): (BrickCell | null)[][] | null {
  if (!Array.isArray(raw) || raw.length !== boardSize) return null;
  const board: (BrickCell | null)[][] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length !== boardSize) return null;
    const nextRow: (BrickCell | null)[] = [];
    for (const cell of row) {
      if (cell === null) {
        nextRow.push(null);
      } else if (isBrickCell(cell)) {
        nextRow.push(cloneBrick(cell));
      } else {
        return null;
      }
    }
    board.push(nextRow);
  }
  return board;
}

function validateQueues(
  raw: unknown,
  boardSize: number,
): Record<Side, BrickCell[][]> | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const sides: Side[] = ['top', 'bottom', 'left', 'right'];
  const out = {} as Record<Side, BrickCell[][]>;
  for (const side of sides) {
    const lanes = obj[side];
    if (!Array.isArray(lanes) || lanes.length !== boardSize) return null;
    const nextLanes: BrickCell[][] = [];
    const defaultDir = sideToDir(side);
    for (const lane of lanes) {
      if (!Array.isArray(lane) || lane.length !== 3) return null;
      const nextBricks: BrickCell[] = [];
      for (const b of lane) {
        if (!isBrickCell(b)) return null;
        if (b.kind === 'bomb' || b.kind === 'stone') {
          nextBricks.push(cloneBrick(b));
        } else {
          nextBricks.push({
            color: b.color,
            kind: b.kind,
            dir: b.dir ?? defaultDir,
          });
        }
      }
      nextLanes.push(nextBricks);
    }
    out[side] = nextLanes;
  }
  return out;
}

export function validateSavedGameState(raw: unknown): SavedGameState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  // Support importing either a full SavedGameSlot file or a bare SavedGameState object
  if (obj.state && typeof obj.state === 'object' && obj.version === undefined) {
    return validateSavedGameState(obj.state);
  }

  const mode: GameMode | null =
    obj.mode === 'strategy' || obj.mode === 'arcade' ? obj.mode : null;
  if (!mode) return null;

  const validPhases: GamePhase[] = [
    'TITLE_MENU',
    'PLAYING',
    'PAUSED',
    'LEVEL_CLEAR',
    'GAME_OVER',
  ];
  const phase: GamePhase =
    typeof obj.phase === 'string' && validPhases.includes(obj.phase as GamePhase)
      ? (obj.phase as GamePhase)
      : 'PLAYING';

  const boardSize = Number(obj.boardSize);
  if (
    !Number.isInteger(boardSize) ||
    boardSize < 10 ||
    boardSize > 20 ||
    boardSize % 2 !== 0
  ) {
    return null;
  }

  const colorCount = Number(obj.colorCount);
  if (!Number.isInteger(colorCount) || colorCount < 3 || colorCount > 10) {
    return null;
  }

  const board = validateBoard(obj.board, boardSize);
  const queues = validateQueues(obj.queues, boardSize);
  if (!board || !queues) return null;

  const validSides: Side[] = ['top', 'bottom', 'left', 'right'];
  const history: GameSnapshot[] = [];
  if (Array.isArray(obj.history)) {
    for (const item of obj.history) {
      if (!item || typeof item !== 'object') continue;
      const snap = item as Record<string, unknown>;
      const snapBoard = validateBoard(snap.board, boardSize);
      const snapQueues = validateQueues(snap.queues, boardSize);
      if (
        snapBoard &&
        snapQueues &&
        typeof snap.shotSide === 'string' &&
        validSides.includes(snap.shotSide as Side) &&
        typeof snap.shotLane === 'number' &&
        Number.isInteger(snap.shotLane) &&
        snap.shotLane >= 0 &&
        snap.shotLane < boardSize
      ) {
        history.push({
          board: snapBoard,
          queues: snapQueues,
          shotSide: snap.shotSide as Side,
          shotLane: snap.shotLane,
          score: Math.max(0, Number(snap.score) || 0),
          cleared: Math.max(0, Number(snap.cleared) || 0),
          shotsSinceBomb: Math.max(0, Number(snap.shotsSinceBomb) || 0),
        });
      }
    }
  }

  return {
    version: 1,
    mode,
    phase,
    boardSize,
    colorCount,
    level: Math.max(1, Number(obj.level) || 1),
    score: Math.max(0, Number(obj.score) || 0),
    cleared: Math.max(0, Number(obj.cleared) || 0),
    targetsTotal: Math.max(0, Number(obj.targetsTotal) || 0),
    targetsRemaining: Math.max(0, Number(obj.targetsRemaining) || 0),
    lastCombo: Math.max(0, Number(obj.lastCombo) || 0),
    shotsSinceBomb: Math.max(0, Number(obj.shotsSinceBomb) || 0),
    arcadeTimer: Math.max(0, Number(obj.arcadeTimer) || 0),
    randomizeQueuesOnUndo: Boolean(obj.randomizeQueuesOnUndo),
    randomizeQueuesOnResize: Boolean(obj.randomizeQueuesOnResize),
    modifyOuterBricksOnResize: Boolean(obj.modifyOuterBricksOnResize),
    board,
    queues,
    history,
  };
}

function persistSavedGames(slots: SavedGameSlot[]) {
  try {
    localStorage.setItem(SAVED_GAMES_KEY, JSON.stringify(slots));
  } catch {
    // Ignore storage quota errors in restricted frames
  }
}

export function loadSavedGames(): SavedGameSlot[] {
  try {
    const raw = localStorage.getItem(SAVED_GAMES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: SavedGameSlot[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const slot = item as Record<string, unknown>;
      const state = validateSavedGameState(slot.state);
      if (
        typeof slot.id === 'string' &&
        slot.id.length > 0 &&
        typeof slot.name === 'string' &&
        typeof slot.savedAt === 'number' &&
        state
      ) {
        valid.push({
          id: slot.id,
          name: slot.name.trim() || 'Saved Game',
          savedAt: slot.savedAt,
          state,
        });
      }
    }
    return valid.sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export function saveGameSlot(slot: SavedGameSlot): SavedGameSlot[] {
  const existing = loadSavedGames().filter((s) => s.id !== slot.id);
  const next = [slot, ...existing].slice(0, MAX_SAVED_SLOTS);
  persistSavedGames(next);
  return next;
}

export function deleteSavedGame(id: string): SavedGameSlot[] {
  const next = loadSavedGames().filter((s) => s.id !== id);
  persistSavedGames(next);
  return next;
}

export function loadLastGame(): SavedGameState | null {
  try {
    const raw = localStorage.getItem(LAST_GAME_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return validateSavedGameState(parsed);
  } catch {
    return null;
  }
}

export function saveLastGame(state: SavedGameState): void {
  try {
    localStorage.setItem(LAST_GAME_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in restricted frames
  }
}

export function loadUserPrefs(): UserPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { soundVolume: 100 };
    const parsed = JSON.parse(raw) as Partial<UserPrefs> & { soundEnabled?: unknown };
    if (typeof parsed.soundVolume === 'number' && Number.isFinite(parsed.soundVolume)) {
      return {
        soundVolume: Math.max(0, Math.min(100, Math.round(parsed.soundVolume))),
      };
    }
    if (typeof parsed.soundEnabled === 'boolean') {
      return { soundVolume: parsed.soundEnabled ? 100 : 0 };
    }
    return { soundVolume: 100 };
  } catch {
    return { soundVolume: 100 };
  }
}

export function saveUserPrefs(prefs: UserPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors in restricted frames
  }
}
