// Every tuning knob for the game lives here. The same file is used by the browser and the server,
// so a change applies to practice games and online matches alike.
export const CONFIG = {
  // --- How a match is won -------------------------------------------------------------------
  turnLimit: 150,        // the Railmen's funding, in turns (one turn = both sides move once)
  holdTurns: 3,          // turns the finished line must stand before the Railmen win
  fundingPerTurn: 1000,  // dollars burned per turn; display only

  // The States the Railmen start with cannot be attacked, so the Railmen can never be wiped out and
  // the fight stays on the frontier. Set false for a free-for-all over the whole map.
  safeHomeland: true,

  // --- Men ----------------------------------------------------------------------------------
  cylinder: 6,           // most men either side can send into one shootout (one chambered round each)
  maxGarrison: 12,       // most men one territory can hold: two full cylinders
  // men received each turn = base + floor(territories held / perRegions) + forts held * fortIncome
  income: { R: { base: 5, perRegions: 8 }, F: { base: 3, perRegions: 8 } },
  fortIncome: 1,         // extra men per turn for each fort held
  fortShield: 1,         // hits a fort's wall soaks up in the first assault on it each turn
  moves: 1,              // troop moves allowed at the end of a turn

  // Starting garrisons. "front" = borders the enemy at the start.
  setup: {
    R: { interior: 1, front: 4, port: 2 },
    F: { interior: 2, front: 3, fort: 6, port: 5 },
  },

  // --- The shootout -------------------------------------------------------------------------
  duel: {
    seconds: 45,         // length of one shootout
    countdownMs: 3000,   // "3, 2, 1, draw"
    cockMs: 450,         // time to thumb the hammer back between shots
    graceMs: 3000,       // after the attacker's last round, time the defender still has to shoot
    invulnMs: 800,       // after a man goes down, time before the next one can be hit
  },

  // Odds per bullet when a fight is settled with no player at the trigger (bots, absent players).
  auto: { atkHit: 0.45, defHit: 0.45 },

  // --- Online play --------------------------------------------------------------------------
  online: {
    offerMs: 8000,                    // how long a defender has to answer "defend it yourself?"
    liveTurnMs: 4 * 60 * 1000,        // turn clock while the player is in the match
    awayTurnMs: 24 * 60 * 60 * 1000,  // turn clock while they are away
    missedTurnsToForfeit: 3,
    botAfterMs: 25000,                // matchmaking: seat a bot if nobody else is waiting by then
  },
};
