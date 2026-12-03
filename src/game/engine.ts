import { sfx } from './sound';
import {
  loadHighScores,
  loadLastGame,
  recordHighScore,
  saveLastGame,
} from './storage';
import type {
  BrickCell,
  BrickDirection,
  GameMode,
  GamePhase,
  GameSnapshot,
  HudState,
  SavedGameState,
  Side,
} from './types';

export const MIN_BOARD_SIZE = 10;
export const MAX_BOARD_SIZE = 20;
export const QUEUE_DEPTH = 3;

export const BRICK_PALETTE = [
  { fill: '#ef4444', light: '#fca5a5', dark: '#991b1b', name: 'Red', darkInk: false },
  { fill: '#2563eb', light: '#93c5fd', dark: '#1e3a8a', name: 'Blue', darkInk: false },
  { fill: '#16a34a', light: '#86efac', dark: '#14532d', name: 'Green', darkInk: false },
  { fill: '#eab308', light: '#fde047', dark: '#854d0e', name: 'Yellow', darkInk: true },
  { fill: '#9333ea', light: '#d8b4fe', dark: '#581c87', name: 'Purple', darkInk: false },
  { fill: '#06b6d4', light: '#67e8f9', dark: '#155e75', name: 'Cyan', darkInk: false },
  { fill: '#f97316', light: '#fdba74', dark: '#9a3412', name: 'Orange', darkInk: false },
  { fill: '#ec4899', light: '#f9a8d4', dark: '#831843', name: 'Pink', darkInk: false },
  { fill: '#84cc16', light: '#bef264', dark: '#3f6212', name: 'Lime', darkInk: true },
  { fill: '#e2e8f0', light: '#ffffff', dark: '#64748b', name: 'Pearl', darkInk: true },
] as const;

function sideToDir(side: Side): BrickDirection {
  if (side === 'top') return 'down';
  if (side === 'bottom') return 'up';
  if (side === 'left') return 'right';
  return 'left';
}

function dirDelta(dir: BrickDirection): { dr: number; dc: number } {
  if (dir === 'up') return { dr: -1, dc: 0 };
  if (dir === 'down') return { dr: 1, dc: 0 };
  if (dir === 'left') return { dr: 0, dc: -1 };
  return { dr: 0, dc: 1 };
}

interface FlyingBrick {
  brick: BrickCell;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  vx: number;
  vy: number;
  exitsBoard: boolean;
  boardR: number;
  boardC: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  size: number;
  life: number;
}

interface FloatingText {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
}

export class BrickShooterGame {
  private board: (BrickCell | null)[][] = [];
  private queues: Record<Side, BrickCell[][]> = {
    top: [],
    bottom: [],
    left: [],
    right: [],
  };
  private slidingBricks: FlyingBrick[] = [];
  private particles: Particle[] = [];
  private floatingTexts: FloatingText[] = [];
  private history: GameSnapshot[] = [];
  private hoverTarget: { side: Side; lane: number } | null = null;

  public mode: GameMode = 'strategy';
  public phase: GamePhase = 'PLAYING';
  public score = 0;
  public cleared = 0;
  public level = 1;
  public boardSize = 10;
  public colorCount = 5;
  public lastCombo = 0;
  public randomizeQueuesOnUndo = false;
  public randomizeQueuesOnResize = false;
  public modifyOuterBricksOnResize = false;

  private get totalCells(): number {
    return this.boardSize + QUEUE_DEPTH * 2;
  }

  private shotsSinceBomb = 0;
  private arcadeTimer = 0;
  private hudSyncAccum = 0;
  private shakeTime = 0;
  private shakeIntensity = 0;
  private levelFlashId = 0;
  private highScores = loadHighScores();
  private onHudChange: (state: HudState) => void;

  constructor(onHudChange: (state: HudState) => void) {
    this.onHudChange = onHudChange;
    const savedLastGame = loadLastGame();
    if (savedLastGame) {
      this.restoreState(savedLastGame);
    } else {
      this.setupBoardForLevel(1, false);
      this.phase = 'PLAYING';
      this.persistLastGame();
      this.emitHud();
    }
  }

  private randColor(): number {
    return Math.floor(Math.random() * this.colorCount);
  }

  private randCounter(): number {
    return 1 + Math.floor(Math.random() * 3);
  }

  private createRandomQueueBrick(side: Side): BrickCell {
    if (Math.random() < 0.045) {
      return { color: this.randColor(), kind: 'bomb', counter: this.randCounter() };
    }
    return { color: this.randColor(), kind: 'normal', dir: sideToDir(side) };
  }

  private getLevelConfig(level: number, mode: GameMode) {
    const stoneCount =
      level <= 1
        ? 1
        : level === 2
          ? 1 + Math.floor(Math.random() * 2)
          : level === 3
            ? 1 + Math.floor(Math.random() * 3)
            : 3 + Math.floor(Math.random() * 3);

    if (mode === 'arcade') {
      return {
        colors: this.colorCount,
        stoneCount,
        bombCount: Math.min(4, 1 + Math.floor((level - 1) / 2)),
      };
    }
    const bombCount = Math.min(4, 1 + Math.floor((level + 1) / 2));
    return { colors: this.colorCount, stoneCount, bombCount };
  }

  private createFreshQueues(): Record<Side, BrickCell[][]> {
    const makeSide = (side: Side) =>
      Array.from({ length: this.boardSize }, () =>
        Array.from({ length: QUEUE_DEPTH }, () => this.createRandomQueueBrick(side)),
      );
    return {
      top: makeSide('top'),
      bottom: makeSide('bottom'),
      left: makeSide('left'),
      right: makeSide('right'),
    };
  }

  private setupBoardForLevel(level: number, preserveScore: boolean) {
    this.level = level;
    const cfg = this.getLevelConfig(level, this.mode);
    this.colorCount = cfg.colors;

    if (!preserveScore) {
      this.score = 0;
      this.cleared = 0;
    }

    this.board = Array.from({ length: this.boardSize }, () =>
      Array.from({ length: this.boardSize }, () => null),
    );

    // Build center cluster proportional to boardSize while keeping outer entry rings clear
    const margin = Math.max(2, Math.floor(this.boardSize * 0.2));
    const minIdx = margin;
    const maxIdx = this.boardSize - 1 - margin;
    const mid = (this.boardSize - 1) / 2;
    const radius = (this.boardSize - margin * 2) * 0.62;

    for (let r = minIdx; r <= maxIdx; r++) {
      for (let c = minIdx; c <= maxIdx; c++) {
        const distFromCenter = Math.abs(r - mid) + Math.abs(c - mid);
        if (distFromCenter <= radius && ((r + c) % 2 === 0 || Math.random() < 0.45)) {
          this.board[r][c] = { color: this.randColor(), kind: 'normal' };
        }
      }
    }

    // Remove any accidental initial 3+ matches silently
    this.clearMatches(false);

    // Collect remaining occupied cells for placing Target and Stone bricks
    const occupied: [number, number][] = [];
    for (let r = minIdx; r <= maxIdx; r++) {
      for (let c = minIdx; c <= maxIdx; c++) {
        if (this.board[r][c] !== null) occupied.push([r, c]);
      }
    }

    // Shuffle occupied coordinates
    for (let i = occupied.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [occupied[i], occupied[j]] = [occupied[j], occupied[i]];
    }

    // Place Stone, Bomb, and Target bricks in inner cluster (stones guaranteed by level rule)
    const innerSpan = Math.max(1, maxIdx - minIdx + 1);
    let cursor = 0;

    for (let i = 0; i < cfg.stoneCount; i++) {
      let r: number;
      let c: number;
      if (cursor < occupied.length) {
        [r, c] = occupied[cursor++];
      } else {
        r = minIdx + (i % innerSpan);
        c = minIdx + ((i * 2 + 1) % innerSpan);
      }
      this.board[r][c] = {
        color: this.randColor(),
        kind: 'stone',
        counter: this.randCounter(),
      };
    }

    for (let i = 0; i < cfg.bombCount && cursor < occupied.length; i++) {
      const [r, c] = occupied[cursor++];
      this.board[r][c] = {
        color: this.randColor(),
        kind: 'bomb',
        counter: this.randCounter(),
      };
    }

    // Generate outer queues
    this.shotsSinceBomb = 0;
    this.queues = this.createFreshQueues();

    this.slidingBricks = [];
    this.particles = [];
    this.floatingTexts = [];
    this.history = [];
    this.arcadeTimer = 0;
    this.lastCombo = 0;
  }

  public startNewGame(mode?: GameMode) {
    if (mode) this.mode = mode;
    this.setupBoardForLevel(1, false);
    this.phase = 'PLAYING';
    this.persistLastGame();
    this.emitHud();
  }

  public setMode(mode: GameMode) {
    if (this.mode === mode && this.phase === 'PLAYING') return;
    this.mode = mode;
    this.setupBoardForLevel(1, false);
    this.phase = 'PLAYING';
    this.persistLastGame();
    this.emitHud();
  }

  public togglePause() {
    if (this.phase === 'PLAYING') {
      this.phase = 'PAUSED';
      this.emitHud();
    } else if (this.phase === 'PAUSED') {
      this.phase = 'PLAYING';
      this.emitHud();
    }
  }

  public setBoardSize(size: number) {
    const clamped = Math.max(MIN_BOARD_SIZE, Math.min(MAX_BOARD_SIZE, Math.round(size)));
    const nextSize = Math.round((clamped - MIN_BOARD_SIZE) / 2) * 2 + MIN_BOARD_SIZE;
    if (nextSize === this.boardSize) return;

    if (this.phase === 'TITLE_MENU') {
      this.boardSize = nextSize;
      this.setupBoardForLevel(1, false);
      this.phase = 'PLAYING';
      this.persistLastGame();
      this.emitHud();
      return;
    }

    this.settleSlidingBricks(false);

    const oldSize = this.boardSize;
    const delta = (nextSize - oldSize) / 2;

    const nextBoard: (BrickCell | null)[][] = Array.from({ length: nextSize }, () =>
      Array.from({ length: nextSize }, () => null),
    );
    const droppedBricks: BrickCell[] = [];
    const droppedTargets: BrickCell[] = [];

    let oldBrickCount = 0;
    for (let r = 0; r < oldSize; r++) {
      for (let c = 0; c < oldSize; c++) {
        const cell = this.board[r][c];
        if (!cell) continue;
        oldBrickCount++;
        const nr = r + delta;
        const nc = c + delta;
        if (nr >= 0 && nr < nextSize && nc >= 0 && nc < nextSize) {
          nextBoard[nr][nc] = cell;
        } else if (!this.modifyOuterBricksOnResize) {
          // Switch OFF: try nudging trimmed bricks onto the new inner edge
          const cr = Math.max(0, Math.min(nextSize - 1, nr));
          const cc = Math.max(0, Math.min(nextSize - 1, nc));
          if (nextBoard[cr][cc] === null) {
            nextBoard[cr][cc] = cell;
          } else {
            droppedBricks.push(cell);
          }
        }
      }
    }

    // Place any remaining preserved bricks when modifyOuterBricksOnResize is OFF
    if (!this.modifyOuterBricksOnResize && droppedBricks.length > 0) {
      const emptyEdge: [number, number][] = [];
      for (let r = 0; r < nextSize; r++) {
        for (let c = 0; c < nextSize; c++) {
          if (
            (r === 0 || r === nextSize - 1 || c === 0 || c === nextSize - 1) &&
            nextBoard[r][c] === null
          ) {
            emptyEdge.push([r, c]);
          }
        }
      }
      for (const brick of droppedBricks) {
        if (emptyEdge.length === 0) break;
        const idx = Math.floor(Math.random() * emptyEdge.length);
        const [er, ec] = emptyEdge.splice(idx, 1)[0];
        nextBoard[er][ec] = brick;
      }
    }

    if (this.modifyOuterBricksOnResize && (delta < 0 || delta > 0)) {
      const orthoDirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];

      const getOutsideEmpty = (): boolean[][] => {
        const outside = Array.from({ length: nextSize }, () =>
          Array<boolean>(nextSize).fill(false),
        );
        const bfs: [number, number][] = [];
        for (let i = 0; i < nextSize; i++) {
          for (const [r, c] of [
            [0, i],
            [nextSize - 1, i],
            [i, 0],
            [i, nextSize - 1],
          ]) {
            if (nextBoard[r][c] === null && !outside[r][c]) {
              outside[r][c] = true;
              bfs.push([r, c]);
            }
          }
        }
        for (let head = 0; head < bfs.length; head++) {
          const [cr, cc] = bfs[head];
          for (const [dr, dc] of orthoDirs) {
            const nr = cr + dr;
            const nc = cc + dc;
            if (
              nr >= 0 &&
              nr < nextSize &&
              nc >= 0 &&
              nc < nextSize &&
              !outside[nr][nc] &&
              nextBoard[nr][nc] === null
            ) {
              outside[nr][nc] = true;
              bfs.push([nr, nc]);
            }
          }
        }
        return outside;
      };

      // When shrinking: randomly remove 8 outer bricks per step
      if (delta < 0) {
        const steps = Math.abs(delta);
        let currentCount = 0;
        for (let r = 0; r < nextSize; r++) {
          for (let c = 0; c < nextSize; c++) {
            const cell = nextBoard[r][c];
            if (!cell) continue;
            currentCount++;
          }
        }

        const desiredTotal = Math.max(0, oldBrickCount - steps * 8);
        let remainingToRemove = Math.max(0, currentCount - desiredTotal);

        while (remainingToRemove > 0) {
          const outside = getOutsideEmpty();
          const outerBricks: [number, number][] = [];

          for (let r = 0; r < nextSize; r++) {
            for (let c = 0; c < nextSize; c++) {
              const cell = nextBoard[r][c];
              if (!cell) continue;
              let isOuter =
                r === 0 || r === nextSize - 1 || c === 0 || c === nextSize - 1;
              if (!isOuter) {
                for (const [dr, dc] of orthoDirs) {
                  if (outside[r + dr][c + dc]) {
                    isOuter = true;
                    break;
                  }
                }
              }
              if (isOuter) outerBricks.push([r, c]);
            }
          }

          if (outerBricks.length === 0) break;

          for (let i = outerBricks.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [outerBricks[i], outerBricks[j]] = [outerBricks[j], outerBricks[i]];
          }

          const batch = Math.min(remainingToRemove, outerBricks.length);
          for (let i = 0; i < batch; i++) {
            const [r, c] = outerBricks[i];
            nextBoard[r][c] = null;
          }
          remainingToRemove -= batch;
        }
      }

      // When enlarging: randomly add 8 outer bricks per step around the outside (skipping interior gaps)
      if (delta > 0) {
        const desiredAdd = delta * 8;

        const wouldMatch3 = (sr: number, sc: number, col: number): boolean => {
          let count = 1;
          const visited = new Set<string>([`${sr},${sc}`]);
          const stack: [number, number][] = [];
          for (const [dr, dc] of orthoDirs) {
            const nr = sr + dr;
            const nc = sc + dc;
            if (
              nr >= 0 &&
              nr < nextSize &&
              nc >= 0 &&
              nc < nextSize &&
              nextBoard[nr][nc]?.color === col
            ) {
              const key = `${nr},${nc}`;
              if (!visited.has(key)) {
                visited.add(key);
                stack.push([nr, nc]);
              }
            }
          }
          while (stack.length > 0) {
            const [cr, cc] = stack.pop()!;
            count++;
            if (count >= 3) return true;
            for (const [dr, dc] of orthoDirs) {
              const nr = cr + dr;
              const nc = cc + dc;
              if (
                nr >= 0 &&
                nr < nextSize &&
                nc >= 0 &&
                nc < nextSize &&
                nextBoard[nr][nc]?.color === col
              ) {
                const key = `${nr},${nc}`;
                if (!visited.has(key)) {
                  visited.add(key);
                  stack.push([nr, nc]);
                }
              }
            }
          }
          return false;
        };

        let added = 0;
        while (added < desiredAdd) {
          const outside = getOutsideEmpty();
          const outerFrontier: [number, number][] = [];

          for (let r = 1; r < nextSize - 1; r++) {
            for (let c = 1; c < nextSize - 1; c++) {
              if (!outside[r][c] || nextBoard[r][c] !== null) continue;
              let touchesBrick = false;
              for (let dr = -1; dr <= 1 && !touchesBrick; dr++) {
                for (let dc = -1; dc <= 1; dc++) {
                  if (dr === 0 && dc === 0) continue;
                  const nb = nextBoard[r + dr]?.[c + dc];
                  if (nb !== null && nb !== undefined) {
                    touchesBrick = true;
                    break;
                  }
                }
              }
              if (touchesBrick) outerFrontier.push([r, c]);
            }
          }

          // Fallback if board had 0 bricks
          if (outerFrontier.length === 0) {
            const cmid = Math.floor(nextSize / 2);
            for (let r = Math.max(1, cmid - 2); r <= Math.min(nextSize - 2, cmid + 1); r++) {
              for (let c = Math.max(1, cmid - 2); c <= Math.min(nextSize - 2, cmid + 1); c++) {
                if (outside[r][c] && nextBoard[r][c] === null) {
                  outerFrontier.push([r, c]);
                }
              }
            }
          }

          if (outerFrontier.length === 0) break;

          for (let i = outerFrontier.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [outerFrontier[i], outerFrontier[j]] = [outerFrontier[j], outerFrontier[i]];
          }

          let placedInPass = 0;
          for (let i = 0; i < outerFrontier.length && added < desiredAdd; i++) {
            const [r, c] = outerFrontier[i];
            const safeColors: number[] = [];
            for (let col = 0; col < this.colorCount; col++) {
              if (!wouldMatch3(r, c, col)) safeColors.push(col);
            }
            if (safeColors.length === 0) continue;
            const chosenColor = safeColors[Math.floor(Math.random() * safeColors.length)];
            nextBoard[r][c] = { color: chosenColor, kind: 'normal' };
            added++;
            placedInPass++;
          }

          if (placedInPass === 0) break;
        }
      }
    }

    this.board = nextBoard;
    this.boardSize = nextSize;

    if (this.randomizeQueuesOnResize) {
      this.queues = this.createFreshQueues();
    } else {
      const sides: Side[] = ['top', 'bottom', 'left', 'right'];
      const nextQueues: Record<Side, BrickCell[][]> = {
        top: [],
        bottom: [],
        left: [],
        right: [],
      };
      for (const side of sides) {
        nextQueues[side] = Array.from({ length: nextSize }, (_, lane) => {
          const oldLane = lane - delta;
          if (oldLane >= 0 && oldLane < oldSize) {
            return this.queues[side][oldLane].map((b) => ({ ...b }));
          }
          return Array.from({ length: QUEUE_DEPTH }, () =>
            this.createRandomQueueBrick(side),
          );
        });
      }
      this.queues = nextQueues;
    }

    this.history = [];
    this.particles = [];
    this.floatingTexts = [];
    this.hoverTarget = null;

    if (this.phase === 'GAME_OVER' && this.getOpenLanes().length > 0) {
      this.phase = 'PLAYING';
    } else if (this.phase === 'PLAYING' && this.getOpenLanes().length === 0) {
      this.phase = 'GAME_OVER';
    }

    this.persistLastGame();
    this.emitHud();
  }

  public setColorCount(count: number) {
    const clamped = Math.max(3, Math.min(BRICK_PALETTE.length, Math.round(count)));
    if (clamped === this.colorCount) return;
    this.colorCount = clamped;
    this.setupBoardForLevel(1, false);
    this.phase = 'PLAYING';
    this.persistLastGame();
    this.emitHud();
  }

  public setRandomizeQueuesOnUndo(enabled: boolean) {
    this.randomizeQueuesOnUndo = enabled;
    this.persistLastGame();
    this.emitHud();
  }

  public setRandomizeQueuesOnResize(enabled: boolean) {
    this.randomizeQueuesOnResize = enabled;
    this.persistLastGame();
    this.emitHud();
  }

  public setModifyOuterBricksOnResize(enabled: boolean) {
    this.modifyOuterBricksOnResize = enabled;
    this.persistLastGame();
    this.emitHud();
  }

  private settleSlidingBricks(runPostMove = true) {
    let guard = 0;
    while (this.slidingBricks.length > 0 && guard < 64) {
      guard++;
      const wave = this.slidingBricks;
      this.slidingBricks = [];
      for (const f of wave) {
        if (!f.exitsBoard && f.boardR >= 0 && f.boardR < this.boardSize && f.boardC >= 0 && f.boardC < this.boardSize) {
          this.board[f.boardR][f.boardC] = f.brick;
        }
      }
      this.clearMatches(true);
      this.launchUnblockedBricks();
    }
    this.slidingBricks = [];
    if (runPostMove) {
      this.checkPostMoveState();
    }
  }

  private serializeBoardState(overridePhase?: GamePhase): SavedGameState {
    const effectivePhase =
      overridePhase ??
      (this.phase === 'PAUSED' || this.phase === 'TITLE_MENU' ? 'PLAYING' : this.phase);
    return {
      version: 1,
      mode: this.mode,
      phase: effectivePhase,
      boardSize: this.boardSize,
      colorCount: this.colorCount,
      level: this.level,
      score: this.score,
      cleared: this.cleared,
      lastCombo: this.lastCombo,
      shotsSinceBomb: this.shotsSinceBomb,
      arcadeTimer: this.arcadeTimer,
      randomizeQueuesOnUndo: this.randomizeQueuesOnUndo,
      randomizeQueuesOnResize: this.randomizeQueuesOnResize,
      modifyOuterBricksOnResize: this.modifyOuterBricksOnResize,
      board: this.board.map((row) => row.map((cell) => (cell ? { ...cell } : null))),
      queues: {
        top: this.queues.top.map((q) => q.map((b) => ({ ...b }))),
        bottom: this.queues.bottom.map((q) => q.map((b) => ({ ...b }))),
        left: this.queues.left.map((q) => q.map((b) => ({ ...b }))),
        right: this.queues.right.map((q) => q.map((b) => ({ ...b }))),
      },
      history: this.history.map((snap) => ({
        board: snap.board.map((row) => row.map((cell) => (cell ? { ...cell } : null))),
        queues: {
          top: snap.queues.top.map((q) => q.map((b) => ({ ...b }))),
          bottom: snap.queues.bottom.map((q) => q.map((b) => ({ ...b }))),
          left: snap.queues.left.map((q) => q.map((b) => ({ ...b }))),
          right: snap.queues.right.map((q) => q.map((b) => ({ ...b }))),
        },
        shotSide: snap.shotSide,
        shotLane: snap.shotLane,
        score: snap.score,
        cleared: snap.cleared,
        shotsSinceBomb: snap.shotsSinceBomb,
      })),
    };
  }

  public exportState(overridePhase?: GamePhase): SavedGameState {
    if (this.slidingBricks.length > 0) {
      this.settleSlidingBricks(true);
    }
    return this.serializeBoardState(overridePhase);
  }

  private persistLastGame() {
    saveLastGame(this.serializeBoardState());
  }

  public restoreState(state: SavedGameState) {
    this.mode = state.mode;
    this.boardSize = state.boardSize;
    this.colorCount = state.colorCount;
    this.level = state.level;
    this.score = state.score;
    this.cleared = state.cleared;
    this.lastCombo = state.lastCombo;
    this.shotsSinceBomb = state.shotsSinceBomb;
    this.arcadeTimer = state.arcadeTimer;
    this.randomizeQueuesOnUndo = state.randomizeQueuesOnUndo;
    this.randomizeQueuesOnResize = state.randomizeQueuesOnResize;
    this.modifyOuterBricksOnResize = state.modifyOuterBricksOnResize;
    this.board = state.board.map((row) =>
      row.map((cell) => {
        if (!cell) return null;
        const color = cell.color >= 0 ? cell.color : this.randColor();
        if (cell.kind === 'bomb') {
          return {
            color,
            kind: 'bomb',
            counter:
              typeof cell.counter === 'number' && cell.counter >= 1 && cell.counter <= 3
                ? Math.round(cell.counter)
                : this.randCounter(),
          };
        }
        if (cell.kind === 'stone') {
          return {
            color,
            kind: 'stone',
            counter:
              typeof cell.counter === 'number' && cell.counter >= 1 && cell.counter <= 3
                ? Math.round(cell.counter)
                : this.randCounter(),
          };
        }
        return { ...cell, color };
      }),
    );
    const sanitizeQueueBrick = (b: BrickCell, side: Side): BrickCell => {
      const color = b.color >= 0 ? b.color : this.randColor();
      if (b.kind === 'bomb') {
        return {
          color,
          kind: 'bomb',
          counter:
            typeof b.counter === 'number' && b.counter >= 1 && b.counter <= 3
              ? Math.round(b.counter)
              : this.randCounter(),
        };
      }
      if (b.kind === 'stone') {
        return {
          color,
          kind: 'stone',
          counter:
            typeof b.counter === 'number' && b.counter >= 1 && b.counter <= 3
              ? Math.round(b.counter)
              : this.randCounter(),
        };
      }
      return { ...b, color, dir: b.dir ?? sideToDir(side) };
    };
    this.queues = {
      top: state.queues.top.map((q) => q.map((b) => sanitizeQueueBrick(b, 'top'))),
      bottom: state.queues.bottom.map((q) => q.map((b) => sanitizeQueueBrick(b, 'bottom'))),
      left: state.queues.left.map((q) => q.map((b) => sanitizeQueueBrick(b, 'left'))),
      right: state.queues.right.map((q) => q.map((b) => sanitizeQueueBrick(b, 'right'))),
    };
    this.history = state.history.map((snap) => ({
      board: snap.board.map((row) => row.map((cell) => (cell ? { ...cell } : null))),
      queues: {
        top: snap.queues.top.map((q) => q.map((b) => ({ ...b }))),
        bottom: snap.queues.bottom.map((q) => q.map((b) => ({ ...b }))),
        left: snap.queues.left.map((q) => q.map((b) => ({ ...b }))),
        right: snap.queues.right.map((q) => q.map((b) => ({ ...b }))),
      },
      shotSide: snap.shotSide,
      shotLane: snap.shotLane,
      score: snap.score,
      cleared: snap.cleared,
      shotsSinceBomb: snap.shotsSinceBomb,
    }));
    this.slidingBricks = [];
    this.particles = [];
    this.floatingTexts = [];
    this.hoverTarget = null;
    this.shakeTime = 0;
    this.hudSyncAccum = 0;
    if (state.phase === 'LEVEL_CLEAR' && this.mode === 'strategy') {
      this.setupBoardForLevel(this.level + 1, true);
      this.phase = 'PLAYING';
    } else {
      this.phase =
        state.phase === 'PAUSED' ||
        state.phase === 'TITLE_MENU' ||
        state.phase === 'LEVEL_CLEAR'
          ? 'PLAYING'
          : state.phase;
    }
    this.highScores = recordHighScore(this.mode, this.score, this.level);
    this.persistLastGame();
    this.emitHud();
  }

  public undo() {
    if (this.mode !== 'strategy') return;
    if (this.phase !== 'PLAYING' && this.phase !== 'GAME_OVER') return;
    if (this.slidingBricks.length > 0 || this.history.length === 0) return;
    const prev = this.history.pop()!;
    this.board = prev.board;
    this.queues = prev.queues;
    if (this.randomizeQueuesOnUndo) {
      this.queues[prev.shotSide][prev.shotLane][0] = this.createRandomQueueBrick(prev.shotSide);
    }
    this.score = prev.score;
    this.cleared = prev.cleared;
    this.shotsSinceBomb = prev.shotsSinceBomb;
    this.phase = 'PLAYING';
    sfx.playUndo();
    this.persistLastGame();
    this.emitHud();
  }

  private saveSnapshot(side: Side, lane: number) {
    if (this.mode !== 'strategy') return;
    this.history.push({
      board: this.board.map((row) => row.map((cell) => (cell ? { ...cell } : null))),
      queues: {
        top: this.queues.top.map((q) => q.map((b) => ({ ...b }))),
        bottom: this.queues.bottom.map((q) => q.map((b) => ({ ...b }))),
        left: this.queues.left.map((q) => q.map((b) => ({ ...b }))),
        right: this.queues.right.map((q) => q.map((b) => ({ ...b }))),
      },
      shotSide: side,
      shotLane: lane,
      score: this.score,
      cleared: this.cleared,
      shotsSinceBomb: this.shotsSinceBomb,
    });
    if (this.history.length > 30) this.history.shift();
  }

  private traceShotLane(
    side: Side,
    lane: number,
  ): { blockedEntry: boolean; exitsBoard: boolean; r: number; c: number } {
    const dir = sideToDir(side);
    const { dr, dc } = dirDelta(dir);
    let r = side === 'top' ? 0 : side === 'bottom' ? this.boardSize - 1 : lane;
    let c = side === 'left' ? 0 : side === 'right' ? this.boardSize - 1 : lane;

    if (this.board[r][c] !== null) {
      return { blockedEntry: true, exitsBoard: false, r, c };
    }

    while (true) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr >= this.boardSize || nc < 0 || nc >= this.boardSize) {
        return { blockedEntry: false, exitsBoard: true, r, c };
      }
      if (this.board[nr][nc] !== null) {
        return { blockedEntry: false, exitsBoard: false, r, c };
      }
      r = nr;
      c = nc;
    }
  }

  private launchUnblockedBricks(): boolean {
    const reserved = Array.from({ length: this.boardSize }, () =>
      Array<boolean>(this.boardSize).fill(false),
    );
    const speed = 34 + (this.boardSize - 10) * 1.4;
    let launchedAny = false;
    let progress = true;

    while (progress) {
      progress = false;
      for (let r = 0; r < this.boardSize; r++) {
        for (let c = 0; c < this.boardSize; c++) {
          const cell = this.board[r][c];
          if (!cell || !cell.dir) continue;
          const { dr, dc } = dirDelta(cell.dir);
          let cr = r;
          let cc = c;
          let exitsBoard = false;

          while (true) {
            const nr = cr + dr;
            const nc = cc + dc;
            if (nr < 0 || nr >= this.boardSize || nc < 0 || nc >= this.boardSize) {
              exitsBoard = true;
              break;
            }
            if (this.board[nr][nc] !== null || reserved[nr][nc]) {
              break;
            }
            cr = nr;
            cc = nc;
          }

          if (exitsBoard || cr !== r || cc !== c) {
            this.board[r][c] = null;
            if (!exitsBoard) {
              reserved[cr][cc] = true;
            }
            const targetX = exitsBoard
              ? dc > 0
                ? QUEUE_DEPTH + this.boardSize + 0.35
                : dc < 0
                  ? QUEUE_DEPTH - 1.35
                  : QUEUE_DEPTH + c
              : QUEUE_DEPTH + cc;
            const targetY = exitsBoard
              ? dr > 0
                ? QUEUE_DEPTH + this.boardSize + 0.35
                : dr < 0
                  ? QUEUE_DEPTH - 1.35
                  : QUEUE_DEPTH + r
              : QUEUE_DEPTH + cr;

            this.slidingBricks.push({
              brick: cell,
              x: QUEUE_DEPTH + c,
              y: QUEUE_DEPTH + r,
              targetX,
              targetY,
              vx: dc * speed,
              vy: dr * speed,
              exitsBoard,
              boardR: cr,
              boardC: cc,
            });
            launchedAny = true;
            progress = true;
          }
        }
      }
    }

    return launchedAny;
  }

  public shoot(side: Side, lane: number, isAuto = false) {
    if (this.phase !== 'PLAYING' || this.slidingBricks.length > 0) return;
    const trace = this.traceShotLane(side, lane);
    if (trace.blockedEntry || trace.exitsBoard) return;

    if (!isAuto) {
      this.saveSnapshot(side, lane);
      // Manual shots reduce Arcade pressure slightly
      if (this.mode === 'arcade') {
        this.arcadeTimer = Math.max(0, this.arcadeTimer - 1.1);
      }
    }

    const dir = sideToDir(side);
    const popped = this.queues[side][lane].shift()!;
    const color = popped.color >= 0 ? popped.color : this.randColor();
    const brick: BrickCell =
      popped.kind === 'bomb'
        ? {
            color,
            kind: 'bomb',
            counter: popped.counter ?? this.randCounter(),
          }
        : popped.kind === 'stone'
          ? {
              color,
              kind: 'stone',
              counter: popped.counter ?? this.randCounter(),
            }
          : { ...popped, color, dir: popped.dir ?? dir };
    this.queues[side][lane].push(this.createRandomQueueBrick(side));

    const speed = 38 + (this.boardSize - 10) * 1.4;
    const { dr, dc } = dirDelta(dir);
    const startX =
      side === 'left'
        ? QUEUE_DEPTH - 1
        : side === 'right'
          ? QUEUE_DEPTH + this.boardSize
          : QUEUE_DEPTH + lane;
    const startY =
      side === 'top'
        ? QUEUE_DEPTH - 1
        : side === 'bottom'
          ? QUEUE_DEPTH + this.boardSize
          : QUEUE_DEPTH + lane;

    const targetX = trace.exitsBoard
      ? dc > 0
        ? QUEUE_DEPTH + this.boardSize + 0.35
        : dc < 0
          ? QUEUE_DEPTH - 1.35
          : QUEUE_DEPTH + lane
      : QUEUE_DEPTH + trace.c;
    const targetY = trace.exitsBoard
      ? dr > 0
        ? QUEUE_DEPTH + this.boardSize + 0.35
        : dr < 0
          ? QUEUE_DEPTH - 1.35
          : QUEUE_DEPTH + lane
      : QUEUE_DEPTH + trace.r;

    this.slidingBricks.push({
      brick,
      x: startX,
      y: startY,
      targetX,
      targetY,
      vx: dc * speed,
      vy: dr * speed,
      exitsBoard: trace.exitsBoard,
      boardR: trace.r,
      boardC: trace.c,
    });

    this.emitHud();
  }

  private spawnParticles(r: number, c: number, colorStr: string, count = 8) {
    const gx = QUEUE_DEPTH + c + 0.5;
    const gy = QUEUE_DEPTH + r + 0.5;
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.45;
      const spd = 2.2 + Math.random() * 4.5;
      this.particles.push({
        x: gx,
        y: gy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color: colorStr,
        size: 0.11 + Math.random() * 0.08,
        life: 1,
      });
    }
  }

  private detonateBomb(
    centerR: number,
    centerC: number,
    immuneKeys?: Set<string>,
  ): { eliminated: [number, number][]; chainedBombs: [number, number][] } {
    let destroyed = 0;
    let targetHits = 0;
    const eliminated: [number, number][] = [];
    const chainedBombs: [number, number][] = [];

    // Ensure center bomb is marked cleared and immune
    immuneKeys?.add(`${centerR},${centerC}`);
    this.board[centerR][centerC] = null;
    eliminated.push([centerR, centerC]);
    destroyed++;

    // 3x3 radius explosion
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = centerR + dr;
        const nc = centerC + dc;
        if (nr < 0 || nr >= this.boardSize || nc < 0 || nc >= this.boardSize) continue;
        const cell = this.board[nr][nc];
        if (!cell) continue;

        const key = `${nr},${nc}`;
        if (immuneKeys?.has(key)) continue;

        if (cell.kind === 'bomb') {
          const currentCounter = cell.counter ?? 1;
          if (currentCounter > 1) {
            cell.counter = currentCounter - 1;
            const oldColor = cell.color;
            cell.color = this.randColor();
            this.spawnParticles(
              nr,
              nc,
              BRICK_PALETTE[oldColor]?.fill ?? '#fbbf24',
              6,
            );
            this.floatingTexts.push({
              x: QUEUE_DEPTH + nc + 0.5,
              y: QUEUE_DEPTH + nr + 0.3,
              text: '-1',
              color: '#fbbf24',
              life: 0.8,
            });
            immuneKeys?.add(key);
          } else {
            this.board[nr][nc] = null;
            chainedBombs.push([nr, nc]);
            immuneKeys?.add(key);
            eliminated.push([nr, nc]);
            destroyed++;
          }
        } else if (cell.kind === 'stone') {
          const currentCounter = cell.counter ?? 1;
          if (currentCounter > 1) {
            cell.counter = currentCounter - 1;
            const oldColor = cell.color;
            cell.color = this.randColor();
            this.spawnParticles(
              nr,
              nc,
              BRICK_PALETTE[oldColor]?.fill ?? '#cbd5e1',
              5,
            );
            this.floatingTexts.push({
              x: QUEUE_DEPTH + nc + 0.5,
              y: QUEUE_DEPTH + nr + 0.3,
              text: '-1',
              color: '#cbd5e1',
              life: 0.8,
            });
            immuneKeys?.add(key);
          } else {
            this.board[nr][nc] = null;
            eliminated.push([nr, nc]);
            destroyed++;
          }
        } else {
          // Normal brick - eliminated
          this.board[nr][nc] = null;
          eliminated.push([nr, nc]);
          destroyed++;
        }
      }
    }

    const gained = destroyed * 20;
    this.cleared += destroyed;
    this.score += gained;
    this.lastCombo = destroyed;

    this.floatingTexts.push({
      x: QUEUE_DEPTH + centerC + 0.5,
      y: QUEUE_DEPTH + centerR + 0.3,
      text: `+${gained}`,
      color: '#fbbf24',
      life: 1,
    });

    if (this.mode === 'arcade') {
      this.arcadeTimer = Math.max(0, this.arcadeTimer - 2.4);
    }

    sfx.playBomb();
    return { eliminated, chainedBombs };
  }

  private triggerAdjacentBombs(
    initialEliminated: [number, number][],
    immuneKeys?: Set<string>,
  ) {
    let waveEliminated = initialEliminated;
    const immune = immuneKeys ? new Set(immuneKeys) : new Set<string>();

    while (waveEliminated.length > 0) {
      const bombsToExplode: [number, number][] = [];
      const stonesToEliminate: [number, number][] = [];

      for (let r = 0; r < this.boardSize; r++) {
        for (let c = 0; c < this.boardSize; c++) {
          const key = `${r},${c}`;
          if (immune.has(key)) continue;

          const cell = this.board[r][c];
          if (!cell || (cell.kind !== 'bomb' && cell.kind !== 'stone')) continue;

          const adjacentCleared = waveEliminated.some(
            ([er, ec]) =>
              Math.abs(er - r) <= 1 &&
              Math.abs(ec - c) <= 1 &&
              !(er === r && ec === c),
          );
          if (!adjacentCleared) continue;

          const currentCounter = cell.counter ?? 1;
          if (currentCounter > 1) {
            cell.counter = currentCounter - 1;
            const oldColor = cell.color;
            cell.color = this.randColor(); // Randomly change color or stay same color
            this.spawnParticles(
              r,
              c,
              BRICK_PALETTE[oldColor]?.fill ?? (cell.kind === 'bomb' ? '#fbbf24' : '#cbd5e1'),
              5,
            );
            this.floatingTexts.push({
              x: QUEUE_DEPTH + c + 0.5,
              y: QUEUE_DEPTH + r + 0.3,
              text: '-1',
              color: cell.kind === 'bomb' ? '#fbbf24' : '#cbd5e1',
              life: 0.8,
            });
            immune.add(key);
          } else if (cell.kind === 'bomb') {
            bombsToExplode.push([r, c]);
            immune.add(key);
          } else {
            stonesToEliminate.push([r, c]);
            immune.add(key);
          }
        }
      }

      if (bombsToExplode.length === 0 && stonesToEliminate.length === 0) break;

      const nextWaveEliminated: [number, number][] = [];

      for (const [sr, sc] of stonesToEliminate) {
        if (this.board[sr]?.[sc]?.kind !== 'stone') continue;
        const stoneColor = this.board[sr][sc]?.color ?? 0;
        this.board[sr][sc] = null;
        this.spawnParticles(sr, sc, BRICK_PALETTE[stoneColor]?.fill ?? '#94a3b8', 10);
        this.cleared += 1;
        this.score += 25;
        this.floatingTexts.push({
          x: QUEUE_DEPTH + sc + 0.5,
          y: QUEUE_DEPTH + sr + 0.3,
          text: '+25',
          color: '#cbd5e1',
          life: 1,
        });
        nextWaveEliminated.push([sr, sc]);
      }

      const queue: [number, number][] = [...bombsToExplode];
      while (queue.length > 0) {
        const [br, bc] = queue.shift()!;
        const { chainedBombs } = this.detonateBomb(br, bc, immune);
        for (const cb of chainedBombs) {
          queue.push(cb);
        }
      }

      waveEliminated = nextWaveEliminated;
    }
  }

  private clearMatches(awardScore: boolean): [number, number][] {
    const visited = Array.from({ length: this.boardSize }, () =>
      Array<boolean>(this.boardSize).fill(false),
    );
    const groups: {
      color: number;
      cells: [number, number][];
    }[] = [];
    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];

    for (let r = 0; r < this.boardSize; r++) {
      for (let c = 0; c < this.boardSize; c++) {
        const cell = this.board[r][c];
        if (!cell || cell.color < 0 || visited[r][c]) continue;

        const targetColor = cell.color;
        const group: [number, number][] = [];
        const stack: [number, number][] = [[r, c]];
        visited[r][c] = true;

        while (stack.length > 0) {
          const [cr, cc] = stack.pop()!;
          group.push([cr, cc]);
          for (const [dr, dc] of dirs) {
            const nr = cr + dr;
            const nc = cc + dc;
            if (
              nr >= 0 &&
              nr < this.boardSize &&
              nc >= 0 &&
              nc < this.boardSize &&
              !visited[nr][nc]
            ) {
              const neighbor = this.board[nr][nc];
              if (neighbor && neighbor.color === targetColor) {
                visited[nr][nc] = true;
                stack.push([nr, nc]);
              }
            }
          }
        }

        if (group.length >= 3) {
          groups.push({ color: targetColor, cells: group });
        }
      }
    }

    if (groups.length === 0) return [];

    const matchEliminated: [number, number][] = [];
    const allEliminated: [number, number][] = [];
    const bombsToExplode: [number, number][] = [];
    const immuneThisWave = new Set<string>();
    let totalScoreGained = 0;
    let totalClearedCount = 0;
    let comboSize = 0;

    for (const { color, cells } of groups) {
      const groupSize = cells.length;
      comboSize = Math.max(comboSize, groupSize);
      // In combination of 4 or more, bombs and stones lose 2 counts; otherwise 1 count
      const countLoss = groupSize >= 4 ? 2 : 1;
      let sumR = 0;
      let sumC = 0;
      let targetBonus = 0;
      let groupCleared = 0;

      for (const [r, c] of cells) {
        const cell = this.board[r][c];
        if (!cell) continue;
        sumR += r;
        sumC += c;

        if (cell.kind === 'normal') {
          this.board[r][c] = null;
          matchEliminated.push([r, c]);
          allEliminated.push([r, c]);
          groupCleared++;
          if (awardScore) {
            this.spawnParticles(r, c, BRICK_PALETTE[color]?.fill ?? '#ffffff', 9);
          }
        } else if (cell.kind === 'bomb') {
          immuneThisWave.add(`${r},${c}`);
          const currentCounter = cell.counter ?? 1;
          if (currentCounter <= countLoss) {
            this.board[r][c] = null;
            bombsToExplode.push([r, c]);
          } else {
            cell.counter = currentCounter - countLoss;
            const oldColor = cell.color;
            cell.color = this.randColor(); // Randomly change color or stay same color
            if (awardScore) {
              this.spawnParticles(r, c, BRICK_PALETTE[oldColor]?.fill ?? '#f97316', 8);
              this.floatingTexts.push({
                x: QUEUE_DEPTH + c + 0.5,
                y: QUEUE_DEPTH + r + 0.3,
                text: `-${countLoss}`,
                color: '#fbbf24',
                life: 0.8,
              });
            }
          }
        } else if (cell.kind === 'stone') {
          immuneThisWave.add(`${r},${c}`);
          const currentCounter = cell.counter ?? 1;
          if (currentCounter <= countLoss) {
            this.board[r][c] = null;
            matchEliminated.push([r, c]);
            allEliminated.push([r, c]);
            groupCleared++;
            totalScoreGained += 25;
            if (awardScore) {
              this.spawnParticles(r, c, BRICK_PALETTE[color]?.fill ?? '#94a3b8', 9);
            }
          } else {
            cell.counter = currentCounter - countLoss;
            const oldColor = cell.color;
            cell.color = this.randColor(); // Randomly change color or stay same color
            if (awardScore) {
              this.spawnParticles(r, c, BRICK_PALETTE[oldColor]?.fill ?? '#cbd5e1', 7);
              this.floatingTexts.push({
                x: QUEUE_DEPTH + c + 0.5,
                y: QUEUE_DEPTH + r + 0.3,
                text: `-${countLoss}`,
                color: '#cbd5e1',
                life: 0.8,
              });
            }
          }
        }
      }

      if (awardScore && cells.length > 0) {
        const groupScore =
          groupSize * 15 +
          Math.max(0, groupSize - 3) * 20;
        totalScoreGained += groupScore;
        totalClearedCount += groupCleared;

        this.floatingTexts.push({
          x: QUEUE_DEPTH + sumC / cells.length + 0.5,
          y: QUEUE_DEPTH + sumR / cells.length + 0.3,
          text: groupSize >= 4 ? `+${groupScore} ${groupSize}-Match` : `+${groupScore}`,
          color: groupSize >= 4 ? '#fde047' : '#f8fafc',
          life: 1,
        });
      }
    }

    if (awardScore) {
      this.cleared += totalClearedCount;
      this.score += totalScoreGained;
      this.lastCombo = comboSize;

      if (this.mode === 'arcade') {
        this.arcadeTimer = Math.max(
          0,
          this.arcadeTimer - Math.min(3.0, totalClearedCount * 0.45),
        );
        const nextWave = 1 + Math.floor(this.cleared / 25);
        if (nextWave > this.level) {
          this.level = nextWave;
        }
      }

      sfx.playPop(comboSize);
    }

    // Explode any bombs that reached 0 count from the match group
    const bombQueue: [number, number][] = [...bombsToExplode];
    while (bombQueue.length > 0) {
      const [br, bc] = bombQueue.shift()!;
      const { eliminated: blastElim, chainedBombs } = this.detonateBomb(br, bc, immuneThisWave);
      allEliminated.push(...blastElim);
      for (const cb of chainedBombs) {
        bombQueue.push(cb);
      }
    }

    // Now trigger adjacent bombs and stones that were NOT immune this wave
    // (Only for bricks eliminated directly by match groups, not bomb explosions)
    if (matchEliminated.length > 0) {
      this.triggerAdjacentBombs(matchEliminated, immuneThisWave);
    }

    return allEliminated;
  }

  private countBoardBricks(): number {
    let count = 0;
    for (let r = 0; r < this.boardSize; r++) {
      for (let c = 0; c < this.boardSize; c++) {
        if (this.board[r][c] !== null) count++;
      }
    }
    return count;
  }

  private isBoardEmpty(): boolean {
    return this.countBoardBricks() === 0;
  }

  private getOpenLanes(): { side: Side; lane: number }[] {
    const sides: Side[] = ['top', 'bottom', 'left', 'right'];
    const open: { side: Side; lane: number }[] = [];
    for (const side of sides) {
      for (let lane = 0; lane < this.boardSize; lane++) {
        const trace = this.traceShotLane(side, lane);
        if (!trace.blockedEntry && !trace.exitsBoard) {
          open.push({ side, lane });
        }
      }
    }
    return open;
  }

  private getArcadeInterval(): number {
    return Math.max(3.2, 7.6 - (this.level - 1) * 0.55);
  }

  private checkPostMoveState() {

    if (this.mode === 'strategy') {
      if (this.isBoardEmpty()) {
        const levelBonus = this.level * 150 + 100;
        this.score += levelBonus;
        this.setupBoardForLevel(this.level + 1, true);
        this.phase = 'PLAYING';
        this.levelFlashId++;
        this.highScores = recordHighScore(this.mode, this.score, this.level);
        sfx.playLevelClear();
        this.persistLastGame();
        this.emitHud();
        return;
      }
    }

    if (this.getOpenLanes().length === 0) {
      this.highScores = recordHighScore(this.mode, this.score, this.level);
      this.phase = 'GAME_OVER';
      sfx.playGameOver();
      this.persistLastGame();
      this.emitHud();
      return;
    }

    this.highScores = recordHighScore(this.mode, this.score, this.level);
    this.persistLastGame();
    this.emitHud();
  }

  private emitHud() {
    const modeRecord = this.highScores[this.mode];
    const interval = this.getArcadeInterval();
    this.onHudChange({
      mode: this.mode,
      phase: this.phase,
      score: this.score,
      bestScore: Math.max(modeRecord.bestScore, this.score),
      highestLevel: Math.max(modeRecord.highestLevel, this.level),
      cleared: this.cleared,
      level: this.level,
      boardSize: this.boardSize,
      colorCount: this.colorCount,
      bricksRemaining: this.countBoardBricks(),
      undoCount: this.history.length,
      randomizeQueuesOnUndo: this.randomizeQueuesOnUndo,
      randomizeQueuesOnResize: this.randomizeQueuesOnResize,
      modifyOuterBricksOnResize: this.modifyOuterBricksOnResize,
      arcadePressure:
        this.mode === 'arcade' && this.phase === 'PLAYING'
          ? Math.min(1, this.arcadeTimer / interval)
          : 0,
      lastCombo: this.lastCombo,
      levelFlashId: this.levelFlashId,
    });
  }

  public update(dt: number) {
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
    }

    if (this.phase === 'PLAYING') {
      if (this.slidingBricks.length > 0) {
        const stillFlying: FlyingBrick[] = [];
        const arrivedList: FlyingBrick[] = [];

        for (const f of this.slidingBricks) {
          f.x += f.vx * dt;
          f.y += f.vy * dt;

          const arrived =
            (f.vx > 0 && f.x >= f.targetX) ||
            (f.vx < 0 && f.x <= f.targetX) ||
            (f.vy > 0 && f.y >= f.targetY) ||
            (f.vy < 0 && f.y <= f.targetY);

          if (arrived) {
            arrivedList.push(f);
          } else {
            stillFlying.push(f);
          }
        }

        if (arrivedList.length > 0) {
          this.slidingBricks = stillFlying;

          let anyLandedOnBoard = false;

          for (const f of arrivedList) {
            if (f.exitsBoard) {
              const exitColor =
                f.brick.color >= 0
                  ? BRICK_PALETTE[f.brick.color].fill
                  : f.brick.kind === 'stone'
                    ? '#94a3b8'
                    : '#f97316';
              this.spawnParticles(f.boardR, f.boardC, exitColor, 5);
            } else {
              this.board[f.boardR][f.boardC] = f.brick;
              anyLandedOnBoard = true;
            }
          }

          if (this.slidingBricks.length === 0) {
            const eliminated = this.clearMatches(true);
            if (eliminated.length === 0 && anyLandedOnBoard) {
              this.lastCombo = 0;
              sfx.playLand();
            }

            const cascaded = this.launchUnblockedBricks();
            if (!cascaded) {
              this.checkPostMoveState();
            }
          }
        }
      } else if (this.mode === 'arcade') {
        this.arcadeTimer += dt;
        this.hudSyncAccum += dt;
        const interval = this.getArcadeInterval();
        if (this.arcadeTimer >= interval) {
          this.arcadeTimer = 0;
          this.hudSyncAccum = 0;
          const open = this.getOpenLanes();
          if (open.length > 0) {
            const pick = open[Math.floor(Math.random() * open.length)];
            this.shoot(pick.side, pick.lane, true);
          }
        } else if (this.hudSyncAccum >= 0.06) {
          this.hudSyncAccum = 0;
          this.emitHud();
        }
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
      p.life -= dt * 2.4;
      if (p.life <= 0) this.particles.splice(i, 1);
    }

    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.y -= dt * 1.1;
      ft.life -= dt * 1.35;
      if (ft.life <= 0) this.floatingTexts.splice(i, 1);
    }
  }

  public cellFromPointer(
    px: number,
    py: number,
    canvasSize: number,
  ): { side: Side; lane: number } | null {
    const cell = canvasSize / this.totalCells;
    const gx = Math.floor(px / cell);
    const gy = Math.floor(py / cell);

    const inCol = gx >= QUEUE_DEPTH && gx < QUEUE_DEPTH + this.boardSize;
    const inRow = gy >= QUEUE_DEPTH && gy < QUEUE_DEPTH + this.boardSize;

    if (inCol && gy >= 0 && gy < QUEUE_DEPTH) {
      return { side: 'top', lane: gx - QUEUE_DEPTH };
    }
    if (inCol && gy >= QUEUE_DEPTH + this.boardSize && gy < this.totalCells) {
      return { side: 'bottom', lane: gx - QUEUE_DEPTH };
    }
    if (inRow && gx >= 0 && gx < QUEUE_DEPTH) {
      return { side: 'left', lane: gy - QUEUE_DEPTH };
    }
    if (inRow && gx >= QUEUE_DEPTH + this.boardSize && gx < this.totalCells) {
      return { side: 'right', lane: gy - QUEUE_DEPTH };
    }
    return null;
  }

  public handlePointerMove(px: number, py: number, canvasSize: number) {
    this.hoverTarget = this.cellFromPointer(px, py, canvasSize);
  }

  public handlePointerLeave() {
    this.hoverTarget = null;
  }

  public getHoverCursor(): 'pointer' | 'not-allowed' | 'default' {
    if (this.phase !== 'PLAYING' || this.slidingBricks.length > 0 || !this.hoverTarget) {
      return 'default';
    }
    const trace = this.traceShotLane(this.hoverTarget.side, this.hoverTarget.lane);
    return !trace.blockedEntry && !trace.exitsBoard ? 'pointer' : 'not-allowed';
  }

  public handlePointerDown(px: number, py: number, canvasSize: number) {
    if (this.phase !== 'PLAYING') return;
    const hit = this.cellFromPointer(px, py, canvasSize);
    if (hit) this.shoot(hit.side, hit.lane);
  }

  private drawArrow(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    dir: BrickDirection,
    darkInk: boolean,
  ) {
    ctx.save();
    ctx.translate(cx, cy);
    if (dir === 'up') ctx.rotate(-Math.PI / 2);
    else if (dir === 'down') ctx.rotate(Math.PI / 2);
    else if (dir === 'left') ctx.rotate(Math.PI);

    ctx.strokeStyle = darkInk ? 'rgba(15,23,42,0.74)' : 'rgba(255,255,255,0.82)';
    ctx.lineWidth = Math.max(1.4, r * 0.28);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Arrow pointing right in local rotated coordinates
    ctx.beginPath();
    ctx.moveTo(-r * 0.72, 0);
    ctx.lineTo(r * 0.68, 0);
    ctx.moveTo(r * 0.14, -r * 0.56);
    ctx.lineTo(r * 0.72, 0);
    ctx.lineTo(r * 0.14, r * 0.56);
    ctx.stroke();
    ctx.restore();
  }

  private drawBrick(
    ctx: CanvasRenderingContext2D,
    gx: number,
    gy: number,
    cell: number,
    brick: BrickCell,
    alpha = 1,
    isHighlighted = false,
  ) {
    const pad = Math.max(1.5, cell * 0.085);
    const x = gx * cell + pad;
    const y = gy * cell + pad;
    const s = cell - pad * 2;
    const r = Math.max(3.5, cell * 0.18);
    const cx = x + s / 2;
    const cy = y + s / 2;

    ctx.save();
    ctx.globalAlpha = alpha;

    if (brick.kind === 'stone') {
      const palette = BRICK_PALETTE[brick.color] ?? BRICK_PALETTE[0];
      const counter = brick.counter ?? 1;
      const fragile = counter === 1;

      // Dark granite/slate body
      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.roundRect(x, y, s, s, r);
      ctx.fill();

      // Top bevel highlight
      ctx.globalAlpha = alpha * 0.22;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(x + 2, y + 2, s - 4, Math.max(3, s * 0.22), r * 0.6);
      ctx.fill();
      ctx.globalAlpha = alpha;

      // Colored border matching brick color
      ctx.strokeStyle = palette.fill;
      ctx.lineWidth = Math.max(1.5, cell * 0.055);
      ctx.beginPath();
      ctx.roundRect(x, y, s, s, r);
      ctx.stroke();

      // Corner rivets
      ctx.fillStyle = '#1e293b';
      const off = s * 0.22;
      const rv = Math.max(1.3, cell * 0.05);
      for (const [rx, ry] of [
        [x + off, y + off],
        [x + s - off, y + off],
        [x + off, y + s - off],
        [x + s - off, y + s - off],
      ]) {
        ctx.beginPath();
        ctx.arc(rx, ry, rv, 0, Math.PI * 2);
        ctx.fill();
      }

      // Recessed stone center plate
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = fragile ? '#fde047' : 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Counter text (1..3)
      ctx.fillStyle = fragile ? '#fef08a' : '#f1f5f9';
      ctx.font = `800 ${Math.max(9, Math.round(s * 0.44))}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(counter), cx, cy + s * 0.02);

      if (isHighlighted) {
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.lineWidth = Math.max(1.5, cell * 0.055);
        ctx.beginPath();
        ctx.roundRect(x, y, s, s, r);
        ctx.stroke();
      }

      ctx.restore();
      return;
    }

    if (brick.kind === 'bomb') {
      const palette = BRICK_PALETTE[brick.color] ?? BRICK_PALETTE[0];
      const counter = brick.counter ?? 1;
      const armed = counter === 1;

      // Dark obsidian tile body
      ctx.fillStyle = '#161d2b';
      ctx.beginPath();
      ctx.roundRect(x, y, s, s, r);
      ctx.fill();

      // Top bevel highlight
      ctx.globalAlpha = alpha * 0.08;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(x + 2, y + 2, s - 4, Math.max(1, s * 0.06), r * 0.6);
      ctx.fill();
      ctx.globalAlpha = alpha;

      // Colored border matching brick color
      ctx.strokeStyle = palette.fill;
      ctx.lineWidth = Math.max(1.5, cell * 0.055);
      ctx.beginPath();
      ctx.roundRect(x, y, s, s, r);
      ctx.stroke();

      // Bomb sphere
      ctx.fillStyle = '#0b101b';
      ctx.beginPath();
      ctx.arc(cx, cy + s * 0.06, s * 0.29, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = armed ? '#ef4444' : palette.fill;
      ctx.lineWidth = Math.max(1.2, cell * 0.045);
      ctx.stroke();

      // Spark fuse
      ctx.fillStyle = armed ? '#fde047' : '#fb923c';
      ctx.beginPath();
      ctx.arc(cx + s * 0.16, cy - s * 0.27, s * 0.085, 0, Math.PI * 2);
      ctx.fill();

      // Bomb countdown (1..3)
      ctx.fillStyle = armed ? '#fef08a' : '#f8fafc';
      ctx.font = `800 ${Math.max(9, Math.round(s * 0.44))}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(counter), cx, cy + s * 0.08);

      if (isHighlighted) {
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.lineWidth = Math.max(1.5, cell * 0.055);
        ctx.beginPath();
        ctx.roundRect(x, y, s, s, r);
        ctx.stroke();
      }

      ctx.restore();
      return;
    }

    const palette = BRICK_PALETTE[brick.color] ?? BRICK_PALETTE[0];
    ctx.fillStyle = palette.fill;
    ctx.beginPath();
    ctx.roundRect(x, y, s, s, r);
    ctx.fill();

    // Bottom depth edge
    ctx.fillStyle = palette.dark;
    ctx.globalAlpha = alpha * 0.08;
    ctx.beginPath();
    ctx.roundRect(x + 1, y + s * 0.85, s - 2, s * 0.06, [0, 0, r, r]);
    ctx.fill();

    // Top bevel highlight
    ctx.globalAlpha = alpha * 0.08;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(x + 2, y + 2, s - 4, Math.max(1, s * 0.06), r * 0.6);
    ctx.fill();

    ctx.globalAlpha = alpha;

    if (isHighlighted) {
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = Math.max(1.5, cell * 0.055);
      ctx.beginPath();
      ctx.roundRect(x, y, s, s, r);
      ctx.stroke();
    }

    if (brick.dir) {
      this.drawArrow(ctx, cx, cy, s * 0.29, brick.dir, palette.darkInk);
    }

    ctx.restore();
  }

  public render(ctx: CanvasRenderingContext2D, size: number) {
    const cell = size / this.totalCells;
    ctx.clearRect(0, 0, size, size);

    ctx.save();
    if (this.shakeTime > 0) {
      const mag = (this.shakeTime / 0.2) * this.shakeIntensity;
      ctx.translate(
        (Math.random() - 0.5) * mag * 2,
        (Math.random() - 0.5) * mag * 2,
      );
    }

    const bx = QUEUE_DEPTH * cell;
    const bw = this.boardSize * cell;

    // Outer queue lane tracks (cross shape)
    ctx.fillStyle = '#111827';
    ctx.fillRect(bx, 0, bw, size);
    ctx.fillRect(0, bx, size, bw);

    // Subtle queue depth dividers
    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= this.boardSize; i++) {
      const p = bx + i * cell;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, bx);
      ctx.moveTo(p, bx + bw);
      ctx.lineTo(p, size);
      ctx.moveTo(0, p);
      ctx.lineTo(bx, p);
      ctx.moveTo(bx + bw, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }

    // Inner board background
    ctx.fillStyle = '#171f30';
    ctx.fillRect(bx, bx, bw, bw);

    // Board grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= this.boardSize; i++) {
      const p = bx + i * cell;
      ctx.beginPath();
      ctx.moveTo(p, bx);
      ctx.lineTo(p, bx + bw);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(bx, p);
      ctx.lineTo(bx + bw, p);
      ctx.stroke();
    }

    // Inner board border frame
    ctx.strokeStyle = 'rgba(148,163,184,0.28)';
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, bx, bw, bw);

    // Hover lane trajectory + landing / exit preview
    if (this.hoverTarget && this.phase === 'PLAYING') {
      const { side, lane } = this.hoverTarget;
      const trace = this.traceShotLane(side, lane);
      const canShoot =
        !trace.blockedEntry && !trace.exitsBoard && this.slidingBricks.length === 0;

      ctx.fillStyle = canShoot
        ? 'rgba(255,255,255,0.055)'
        : 'rgba(239,68,68,0.11)';

      if (side === 'top' || side === 'bottom') {
        ctx.fillRect((QUEUE_DEPTH + lane) * cell, bx, cell, bw);
      } else {
        ctx.fillRect(bx, (QUEUE_DEPTH + lane) * cell, bw, cell);
      }

      if (canShoot) {
        const tx = (QUEUE_DEPTH + trace.c) * cell;
        const ty = (QUEUE_DEPTH + trace.r) * cell;
        const pad = Math.max(1.5, cell * 0.1);

        // Dashed path indicator
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.26)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        if (side === 'top') {
          ctx.moveTo(tx + cell / 2, bx);
          ctx.lineTo(tx + cell / 2, ty + cell / 2);
        } else if (side === 'bottom') {
          ctx.moveTo(tx + cell / 2, bx + bw);
          ctx.lineTo(tx + cell / 2, ty + cell / 2);
        } else if (side === 'left') {
          ctx.moveTo(bx, ty + cell / 2);
          ctx.lineTo(tx + cell / 2, ty + cell / 2);
        } else {
          ctx.moveTo(bx + bw, ty + cell / 2);
          ctx.lineTo(tx + cell / 2, ty + cell / 2);
        }
        ctx.stroke();
        ctx.restore();

        // Target cell ghost outline
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(tx + pad, ty + pad, cell - pad * 2, cell - pad * 2, Math.max(3, cell * 0.16));
        ctx.stroke();
      }
    }

    // Outer 4-sided queues
    for (let lane = 0; lane < this.boardSize; lane++) {
      for (let q = 0; q < QUEUE_DEPTH; q++) {
        const alpha = q === 0 ? 1 : q === 1 ? 0.62 : 0.36;
        const isTopHot =
          q === 0 &&
          this.hoverTarget?.side === 'top' &&
          this.hoverTarget.lane === lane;
        const isBottomHot =
          q === 0 &&
          this.hoverTarget?.side === 'bottom' &&
          this.hoverTarget.lane === lane;
        const isLeftHot =
          q === 0 &&
          this.hoverTarget?.side === 'left' &&
          this.hoverTarget.lane === lane;
        const isRightHot =
          q === 0 &&
          this.hoverTarget?.side === 'right' &&
          this.hoverTarget.lane === lane;

        this.drawBrick(
          ctx,
          QUEUE_DEPTH + lane,
          QUEUE_DEPTH - 1 - q,
          cell,
          this.queues.top[lane][q],
          alpha,
          isTopHot,
        );
        this.drawBrick(
          ctx,
          QUEUE_DEPTH + lane,
          QUEUE_DEPTH + this.boardSize + q,
          cell,
          this.queues.bottom[lane][q],
          alpha,
          isBottomHot,
        );
        this.drawBrick(
          ctx,
          QUEUE_DEPTH - 1 - q,
          QUEUE_DEPTH + lane,
          cell,
          this.queues.left[lane][q],
          alpha,
          isLeftHot,
        );
        this.drawBrick(
          ctx,
          QUEUE_DEPTH + this.boardSize + q,
          QUEUE_DEPTH + lane,
          cell,
          this.queues.right[lane][q],
          alpha,
          isRightHot,
        );
      }
    }

    // Board bricks
    for (let r = 0; r < this.boardSize; r++) {
      for (let c = 0; c < this.boardSize; c++) {
        const brick = this.board[r][c];
        if (brick !== null) {
          this.drawBrick(ctx, QUEUE_DEPTH + c, QUEUE_DEPTH + r, cell, brick);
        }
      }
    }

    // Sliding bricks
    for (const f of this.slidingBricks) {
      this.drawBrick(ctx, f.x, f.y, cell, f.brick);
    }

    // Particles
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x * cell, p.y * cell, cell * p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Floating score popups
    for (const ft of this.floatingTexts) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, ft.life);
      ctx.font = `700 ${Math.max(11, Math.round(cell * 0.44))}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#090d15';
      ctx.fillText(ft.text, ft.x * cell + 1, ft.y * cell + 1);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x * cell, ft.y * cell);
      ctx.restore();
    }

    ctx.restore();
  }
}

export function renderSavedBoardThumbnail(
  ctx: CanvasRenderingContext2D,
  size: number,
  state: SavedGameState,
) {
  const boardSize = state.boardSize;
  const totalCells = boardSize + QUEUE_DEPTH * 2;
  const cell = size / totalCells;

  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#090d15';
  ctx.fillRect(0, 0, size, size);

  const bx = QUEUE_DEPTH * cell;
  const bw = boardSize * cell;

  // Cross queue tracks
  ctx.fillStyle = '#111827';
  ctx.fillRect(bx, 0, bw, size);
  ctx.fillRect(0, bx, size, bw);

  // Inner board background
  ctx.fillStyle = '#171f30';
  ctx.fillRect(bx, bx, bw, bw);

  // Subtle grid lines when cell is large enough
  if (cell >= 4) {
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 0.75;
    for (let i = 0; i <= boardSize; i++) {
      const p = bx + i * cell;
      ctx.beginPath();
      ctx.moveTo(p, bx);
      ctx.lineTo(p, bx + bw);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(bx, p);
      ctx.lineTo(bx + bw, p);
      ctx.stroke();
    }
  }

  ctx.strokeStyle = 'rgba(148,163,184,0.32)';
  ctx.lineWidth = 1;
  ctx.strokeRect(bx, bx, bw, bw);

  const drawMiniBrick = (
    gx: number,
    gy: number,
    brick: BrickCell,
    alpha: number,
  ) => {
    const pad = Math.max(0.6, cell * 0.085);
    const x = gx * cell + pad;
    const y = gy * cell + pad;
    const s = Math.max(1.5, cell - pad * 2);
    const r = Math.max(1, Math.min(3, cell * 0.18));
    const cx = x + s / 2;
    const cy = y + s / 2;

    ctx.save();
    ctx.globalAlpha = alpha;

    if (brick.kind === 'stone') {
      const palette = BRICK_PALETTE[brick.color] ?? BRICK_PALETTE[0];
      const counter = brick.counter ?? 1;
      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.roundRect(x, y, s, s, r);
      ctx.fill();
      ctx.strokeStyle = palette.fill;
      ctx.lineWidth = Math.max(1, cell * 0.1);
      ctx.stroke();
      if (s >= 8) {
        ctx.fillStyle = counter === 1 ? '#fef08a' : '#f1f5f9';
        ctx.font = `800 ${Math.max(6, Math.round(s * 0.56))}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(counter), cx, cy + s * 0.02);
      }
      ctx.restore();
      return;
    }

    if (brick.kind === 'bomb') {
      const palette = BRICK_PALETTE[brick.color] ?? BRICK_PALETTE[0];
      const counter = brick.counter ?? 1;
      ctx.fillStyle = '#161d2b';
      ctx.beginPath();
      ctx.roundRect(x, y, s, s, r);
      ctx.fill();
      ctx.strokeStyle = palette.fill;
      ctx.lineWidth = Math.max(0.75, cell * 0.06);
      ctx.stroke();
      if (s >= 8) {
        ctx.fillStyle = counter === 1 ? '#fef08a' : '#f8fafc';
        ctx.font = `800 ${Math.max(6, Math.round(s * 0.56))}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(counter), cx, cy + s * 0.04);
      } else {
        ctx.fillStyle = palette.fill;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(1, s * 0.2), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      return;
    }

    const palette = BRICK_PALETTE[brick.color] ?? BRICK_PALETTE[0];
    ctx.fillStyle = palette.fill;
    ctx.beginPath();
    ctx.roundRect(x, y, s, s, r);
    ctx.fill();

    if (brick.dir && s >= 5) {
      const ar = s * 0.28;
      ctx.save();
      ctx.translate(cx, cy);
      if (brick.dir === 'up') ctx.rotate(-Math.PI / 2);
      else if (brick.dir === 'down') ctx.rotate(Math.PI / 2);
      else if (brick.dir === 'left') ctx.rotate(Math.PI);
      ctx.strokeStyle = palette.darkInk ? 'rgba(15,23,42,0.72)' : 'rgba(255,255,255,0.78)';
      ctx.lineWidth = Math.max(0.9, ar * 0.32);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-ar * 0.65, 0);
      ctx.lineTo(ar * 0.65, 0);
      ctx.moveTo(ar * 0.1, -ar * 0.55);
      ctx.lineTo(ar * 0.68, 0);
      ctx.lineTo(ar * 0.1, ar * 0.55);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  };

  // Queues
  for (let lane = 0; lane < boardSize; lane++) {
    for (let q = 0; q < QUEUE_DEPTH; q++) {
      const alpha = q === 0 ? 1 : q === 1 ? 0.62 : 0.36;
      const topB = state.queues.top[lane]?.[q];
      const botB = state.queues.bottom[lane]?.[q];
      const leftB = state.queues.left[lane]?.[q];
      const rightB = state.queues.right[lane]?.[q];

      if (topB) drawMiniBrick(QUEUE_DEPTH + lane, QUEUE_DEPTH - 1 - q, topB, alpha);
      if (botB) drawMiniBrick(QUEUE_DEPTH + lane, QUEUE_DEPTH + boardSize + q, botB, alpha);
      if (leftB) drawMiniBrick(QUEUE_DEPTH - 1 - q, QUEUE_DEPTH + lane, leftB, alpha);
      if (rightB) drawMiniBrick(QUEUE_DEPTH + boardSize + q, QUEUE_DEPTH + lane, rightB, alpha);
    }
  }

  // Board bricks
  for (let r = 0; r < boardSize; r++) {
    for (let c = 0; c < boardSize; c++) {
      const brick = state.board[r]?.[c];
      if (brick) {
        drawMiniBrick(QUEUE_DEPTH + c, QUEUE_DEPTH + r, brick, 1);
      }
    }
  }
}

