/**
 * Round State Machine for Braains.io-style gameplay
 * LOBBY → STARTING → IN_PROGRESS → ROUND_OVER → LOBBY …
 */
const STATES = {
  LOBBY: 'lobby',
  STARTING: 'starting',
  IN_PROGRESS: 'in_progress',
  ROUND_OVER: 'round_over',
};

class GameLoopManager {
  constructor(options = {}) {
    this.minPlayers = options.minPlayers ?? 1;
    this.startingTime = options.startingTime ?? 15;
    this.roundDuration = options.roundDuration ?? 180;
    this.roundOverTime = options.roundOverTime ?? 7;
    this.state = STATES.LOBBY;
    this.timer = 0;
    this.lastWinner = null;
    this._interval = null;
    this._onTick = options.onTick || (() => {});
    this._onStartingEnd = options.onStartingEnd || (() => {});
    this._onRoundEnd = options.onRoundEnd || (() => {});
    this._onRoundOverEnd = options.onRoundOverEnd || (() => {});
    this.physicsSleep = false;
  }

  get phase() { return this.state; }

  clearTimer() {
    if (this._interval) {
      clearInterval(this._interval);
      this._interval = null;
    }
  }

  _startCountdown(phase, seconds) {
    this.clearTimer();
    this.timer = seconds;
    this._interval = setInterval(() => {
      this.timer--;
      this._onTick({ phase, time: this.timer, winner: this.lastWinner });
      if (this.timer <= 0) {
        this.clearTimer();
        if (phase === STATES.STARTING) this._enterInProgress();
        else if (phase === STATES.IN_PROGRESS) this._onRoundEnd('humans'); // Timer ends = humans win
        else if (phase === STATES.ROUND_OVER) this._exitRoundOver();
      }
    }, 1000);
    this._onTick({ phase, time: this.timer, winner: this.lastWinner });
  }

  tryStartStarting(playerCount) {
    if (playerCount < this.minPlayers || this.state !== STATES.LOBBY) return false;
    this.enterStarting();
    return true;
  }

  enterStarting() {
    this.state = STATES.STARTING;
    this.physicsSleep = false;
    this._startCountdown(STATES.STARTING, this.startingTime);
  }

  _enterInProgress() {
    this.state = STATES.IN_PROGRESS;
    this.physicsSleep = false;
    this._onStartingEnd();
    this._startCountdown(STATES.IN_PROGRESS, this.roundDuration);
  }

  /** Force round end (zombies win / timer ends) */
  finishRound(winner) {
    if (this.state !== STATES.IN_PROGRESS) return;
    this.clearTimer();
    this.lastWinner = winner;
    this.enterRoundOver(winner);
  }

  enterRoundOver(winner) {
    this.state = STATES.ROUND_OVER;
    this.lastWinner = winner;
    this.physicsSleep = true; // Freeze all movement
    this._onRoundEnd(winner);
    this._startCountdown(STATES.ROUND_OVER, this.roundOverTime);
  }

  _exitRoundOver() {
    this.state = STATES.LOBBY;
    this.physicsSleep = false;
    this.alphaZombieSelected = false;
    this.alphaZombieId = null;
    this._onRoundOverEnd();
  }

  effectivePhase(playerCount) {
    if (playerCount < this.minPlayers) return STATES.LOBBY;
    return this.state;
  }
}

module.exports = { GameLoopManager, STATES };