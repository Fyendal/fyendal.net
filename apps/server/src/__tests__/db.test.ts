import { newDb } from "pg-mem";
import { describe, expect, it } from "vitest";
import {
  applyMigrations,
  MIGRATIONS,
  ResetRequiredError,
  SCHEMA_EPOCH,
  withTransaction,
  type Queryable,
} from "../db.js";

function rawDb(): Queryable {
  const { Pool } = newDb().adapters.createPg();
  return new Pool();
}

async function tables(db: Queryable): Promise<string[]> {
  const { rows } = await db.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name",
  );
  return rows.map((row) => String(row.table_name));
}

describe("initial schema", () => {
  it("stops awarding early-tester badges to new users while preserving existing accounts", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 38));
    await db.query(`INSERT INTO users (username, username_lc, pass_hash, created_at)
      VALUES ('Existing', 'existing', 'hash', 1)`);
    await db.query("UPDATE users SET selected_badge = NULL WHERE username_lc = 'existing'");
    await db.query(`INSERT INTO users (username, username_lc, pass_hash, created_at)
      VALUES ('Displaying', 'displaying', 'hash', 1)`);

    await applyMigrations(db, MIGRATIONS);
    await db.query(`INSERT INTO users (username, username_lc, pass_hash, created_at)
      VALUES ('NewPlayer', 'newplayer', 'hash', 2)`);
    expect((await db.query(
      "SELECT username_lc, early_tester, selected_badge FROM users ORDER BY id",
    )).rows).toEqual([
      { username_lc: "existing", early_tester: true, selected_badge: null },
      { username_lc: "displaying", early_tester: true, selected_badge: "early-tester" },
      { username_lc: "newplayer", early_tester: false, selected_badge: null },
    ]);
  });

  it("upgrades durable matchmaking to accept Kayo while retaining existing bot ids", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 37));
    await applyMigrations(db, MIGRATIONS);
    const user = await db.query(`INSERT INTO users (username, username_lc, pass_hash, created_at)
      VALUES ('KayoOwner', 'kayoowner', 'hash', 1) RETURNING id`);
    await db.query(`INSERT INTO matchmaking_entries (user_id, format, deck_id, joined_at)
      VALUES ($1, 'silver-age', 'precon-ska', 1)`, [user.rows[0]!.id]);
    for (const bot of ["kayo", "briar", "starvo"]) {
      await db.query(`INSERT INTO pending_bot_starts (user_id, format, deck_id, bot, card_pool_mode, requested_at)
        VALUES ($1, 'silver-age', 'precon-ska', $2, 'legal', 1)`, [user.rows[0]!.id, bot]);
      expect((await db.query("SELECT bot FROM pending_bot_starts")).rows).toEqual([{ bot }]);
      await db.query("DELETE FROM pending_bot_starts");
    }
    await expect(db.query(`INSERT INTO pending_bot_starts (user_id, format, deck_id, bot, card_pool_mode, requested_at)
      VALUES ($1, 'silver-age', 'precon-ska', 'unknown', 'legal', 1)`, [user.rows[0]!.id])).rejects.toThrow();
  });

  it("upgrades an existing database to accept Levia for pending practice", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 43));
    const user = await db.query(`INSERT INTO users (username, username_lc, pass_hash, created_at)
      VALUES ('LeviaOwner', 'leviaowner', 'hash', 1) RETURNING id`);
    const userId = user.rows[0]!.id;
    await db.query(`INSERT INTO matchmaking_entries (user_id, format, deck_id, joined_at)
      VALUES ($1, 'cc', 'precon-asb', 1)`, [userId]);
    await expect(db.query(`INSERT INTO pending_bot_starts (user_id, format, deck_id, bot, card_pool_mode, requested_at)
      VALUES ($1, 'cc', 'precon-asb', 'levia', 'legal', 1)`, [userId])).rejects.toThrow();

    await applyMigrations(db, MIGRATIONS);
    await applyMigrations(db, MIGRATIONS);
    await db.query(`INSERT INTO pending_bot_starts (user_id, format, deck_id, bot, card_pool_mode, requested_at)
      VALUES ($1, 'cc', 'precon-asb', 'levia', 'legal', 1)`, [userId]);
    expect((await db.query("SELECT bot FROM pending_bot_starts WHERE user_id = $1", [userId])).rows)
      .toEqual([{ bot: "levia" }]);
  });

  it("upgrades an existing database to accept Boltyn for pending practice", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 53));
    const user = await db.query(`INSERT INTO users (username, username_lc, pass_hash, created_at)
      VALUES ('BoltynOwner', 'boltynowner', 'hash', 1) RETURNING id`);
    const userId = user.rows[0]!.id;
    await db.query(`INSERT INTO matchmaking_entries (user_id, format, deck_id, joined_at)
      VALUES ($1, 'cc', 'precon-asb', 1)`, [userId]);
    await expect(db.query(`INSERT INTO pending_bot_starts (user_id, format, deck_id, bot, card_pool_mode, requested_at)
      VALUES ($1, 'cc', 'precon-asb', 'boltyn', 'legal', 1)`, [userId])).rejects.toThrow();

    await applyMigrations(db, MIGRATIONS);
    await applyMigrations(db, MIGRATIONS);
    await db.query(`INSERT INTO pending_bot_starts (user_id, format, deck_id, bot, card_pool_mode, requested_at)
      VALUES ($1, 'cc', 'precon-asb', 'boltyn', 'legal', 1)`, [userId]);
    expect((await db.query("SELECT bot FROM pending_bot_starts WHERE user_id = $1", [userId])).rows)
      .toEqual([{ bot: "boltyn" }]);
    await expect(db.query(`INSERT INTO pending_bot_starts (user_id, format, deck_id, bot, card_pool_mode, requested_at)
      VALUES ($1, 'cc', 'precon-asb', 'unknown', 'legal', 1)`, [userId])).rejects.toThrow();
  });

  it("upgrades an existing database to accept SAGE Ira for pending practice", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 59));
    const user = await db.query(`INSERT INTO users (username, username_lc, pass_hash, created_at)
      VALUES ('IraSageOwner', 'irasageowner', 'hash', 1) RETURNING id`);
    const userId = user.rows[0]!.id;
    await db.query(`INSERT INTO matchmaking_entries (user_id, format, deck_id, joined_at)
      VALUES ($1, 'silver-age', 'precon-sba', 1)`, [userId]);
    await expect(db.query(`INSERT INTO pending_bot_starts (user_id, format, deck_id, bot, card_pool_mode, requested_at)
      VALUES ($1, 'silver-age', 'precon-sba', 'ira-sage', 'legal', 1)`, [userId])).rejects.toThrow();

    await applyMigrations(db, MIGRATIONS);
    await applyMigrations(db, MIGRATIONS);
    await db.query(`INSERT INTO pending_bot_starts (user_id, format, deck_id, bot, card_pool_mode, requested_at)
      VALUES ($1, 'silver-age', 'precon-sba', 'ira-sage', 'legal', 1)`, [userId]);
    expect((await db.query("SELECT bot FROM pending_bot_starts WHERE user_id = $1", [userId])).rows)
      .toEqual([{ bot: "ira-sage" }]);
  });

  it("upgrades an existing database to accept Aurora for pending practice", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 63));
    const user = await db.query(`INSERT INTO users (username, username_lc, pass_hash, created_at)
      VALUES ('AuroraOwner', 'auroraowner', 'hash', 1) RETURNING id`);
    const userId = user.rows[0]!.id;
    await db.query(`INSERT INTO matchmaking_entries (user_id, format, deck_id, joined_at)
      VALUES ($1, 'cc', 'precon-asr', 1)`, [userId]);
    await expect(db.query(`INSERT INTO pending_bot_starts (user_id, format, deck_id, bot, card_pool_mode, requested_at)
      VALUES ($1, 'cc', 'precon-asr', 'aurora', 'legal', 1)`, [userId])).rejects.toThrow();

    await applyMigrations(db, MIGRATIONS);
    await applyMigrations(db, MIGRATIONS);
    await db.query(`INSERT INTO pending_bot_starts (user_id, format, deck_id, bot, card_pool_mode, requested_at)
      VALUES ($1, 'cc', 'precon-asr', 'aurora', 'legal', 1)`, [userId]);
    expect((await db.query("SELECT bot FROM pending_bot_starts WHERE user_id = $1", [userId])).rows)
      .toEqual([{ bot: "aurora" }]);
  });

  it("upgrades an existing database to accept Dorinthea for pending practice", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 64));
    const user = await db.query(`INSERT INTO users (username, username_lc, pass_hash, created_at)
      VALUES ('DorintheaOwner', 'dorintheaowner', 'hash', 1) RETURNING id`);
    const userId = user.rows[0]!.id;
    await db.query(`INSERT INTO matchmaking_entries (user_id, format, deck_id, joined_at)
      VALUES ($1, 'silver-age', 'precon-sba', 1)`, [userId]);
    await expect(db.query(`INSERT INTO pending_bot_starts (user_id, format, deck_id, bot, card_pool_mode, requested_at)
      VALUES ($1, 'silver-age', 'precon-sba', 'dorinthea', 'legal', 1)`, [userId])).rejects.toThrow();

    await applyMigrations(db, MIGRATIONS);
    await applyMigrations(db, MIGRATIONS);
    await db.query(`INSERT INTO pending_bot_starts (user_id, format, deck_id, bot, card_pool_mode, requested_at)
      VALUES ($1, 'silver-age', 'precon-sba', 'dorinthea', 'legal', 1)`, [userId]);
    expect((await db.query("SELECT bot FROM pending_bot_starts WHERE user_id = $1", [userId])).rows)
      .toEqual([{ bot: "dorinthea" }]);
  });

  it("upgrades an existing database to accept Fang for pending practice", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 71));
    const user = await db.query(`INSERT INTO users (username, username_lc, pass_hash, created_at)
      VALUES ('FangOwner', 'fangowner', 'hash', 1) RETURNING id`);
    const userId = user.rows[0]!.id;
    await db.query(`INSERT INTO matchmaking_entries (user_id, format, deck_id, joined_at)
      VALUES ($1, 'cc', 'precon-asr', 1)`, [userId]);
    await expect(db.query(`INSERT INTO pending_bot_starts (user_id, format, deck_id, bot, card_pool_mode, requested_at)
      VALUES ($1, 'cc', 'precon-asr', 'fang', 'legal', 1)`, [userId])).rejects.toThrow();

    await applyMigrations(db, MIGRATIONS);
    await applyMigrations(db, MIGRATIONS);
    await db.query(`INSERT INTO pending_bot_starts (user_id, format, deck_id, bot, card_pool_mode, requested_at)
      VALUES ($1, 'cc', 'precon-asr', 'fang', 'legal', 1)`, [userId]);
    expect((await db.query("SELECT bot FROM pending_bot_starts WHERE user_id = $1", [userId])).rows)
      .toEqual([{ bot: "fang" }]);
  });

  it("upgrades an existing database to accept Gravy for pending practice", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 73));
    const user = await db.query(`INSERT INTO users (username, username_lc, pass_hash, created_at)
      VALUES ('GravyOwner', 'gravyowner', 'hash', 1) RETURNING id`);
    const userId = user.rows[0]!.id;
    await db.query(`INSERT INTO matchmaking_entries (user_id, format, deck_id, joined_at)
      VALUES ($1, 'cc', 'precon-asr', 1)`, [userId]);
    await expect(db.query(`INSERT INTO pending_bot_starts (user_id, format, deck_id, bot, card_pool_mode, requested_at)
      VALUES ($1, 'cc', 'precon-asr', 'gravy', 'legal', 1)`, [userId])).rejects.toThrow();

    await applyMigrations(db, MIGRATIONS);
    await applyMigrations(db, MIGRATIONS);
    await db.query(`INSERT INTO pending_bot_starts (user_id, format, deck_id, bot, card_pool_mode, requested_at)
      VALUES ($1, 'cc', 'precon-asr', 'gravy', 'legal', 1)`, [userId]);
    expect((await db.query("SELECT bot FROM pending_bot_starts WHERE user_id = $1", [userId])).rows)
      .toEqual([{ bot: "gravy" }]);
  });

  it("uses an already checked-out client without reconnecting or releasing it", async () => {
    const statements: string[] = [];
    let released = false;
    const client: Queryable = {
      query: async (text) => {
        statements.push(text);
        return { rows: [], rowCount: 0 };
      },
      connect: async () => {
        throw new Error("checked-out client must not reconnect");
      },
      release: () => {
        released = true;
      },
    };

    await withTransaction(client, async (tx) => {
      await tx.query("SELECT 1");
    });

    expect(statements).toEqual(["BEGIN", "SELECT 1", "COMMIT"]);
    expect(released).toBe(false);
  });

  it("checks out and releases a client when given a pool", async () => {
    const statements: string[] = [];
    let released = false;
    const pool: Queryable = {
      query: async () => {
        throw new Error("transactions must use the checked-out client");
      },
      connect: async () => ({
        query: async (text) => {
          statements.push(text);
          return { rows: [], rowCount: 0 };
        },
        release: () => {
          released = true;
        },
      }),
    };

    await withTransaction(pool, async (tx) => {
      await tx.query("SELECT 1");
    });

    expect(statements).toEqual(["BEGIN", "SELECT 1", "COMMIT"]);
    expect(released).toBe(true);
  });

  it("initializes only an empty database with the clean baseline", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS);
    expect((await db.query("SELECT epoch FROM schema_metadata")).rows).toEqual([{ epoch: SCHEMA_EPOCH }]);
    expect((await db.query(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'room_seats' AND column_name = 'controller'",
    )).rows).toEqual([{ column_name: "controller" }]);
    expect((await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'room_history' AND column_name IN ('snapshot_turn', 'undo_seat')
       ORDER BY column_name`,
    )).rows).toEqual([
      { column_name: "snapshot_turn" },
      { column_name: "undo_seat" },
    ]);
    expect((await db.query(
      `SELECT data_type FROM information_schema.columns
       WHERE table_name = 'replay_participants' AND column_name = 'payload'`,
    )).rows).toEqual([{ data_type: "bytea" }]);
    expect((await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'rooms' AND column_name IN ('allow_future_cards', 'card_pool_mode')
       ORDER BY column_name`,
    )).rows).toEqual([
      { column_name: "allow_future_cards" },
      { column_name: "card_pool_mode" },
    ]);
    expect((await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'users' AND column_name = 'early_tester'`,
    )).rows).toEqual([{ column_name: "early_tester" }]);
    expect((await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'users' AND column_name = 'selected_badge'`,
    )).rows).toEqual([{ column_name: "selected_badge" }]);
    expect((await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'bug_reports' AND column_name = 'fixed_at'`,
    )).rows).toEqual([{ column_name: "fixed_at" }]);
    expect((await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'bug_reports' AND column_name = 'dismissed_at'`,
    )).rows).toEqual([{ column_name: "dismissed_at" }]);
    expect((await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'bug_reports' AND column_name = 'closed_at'`,
    )).rows).toEqual([{ column_name: "closed_at" }]);
    expect(await tables(db)).toEqual(expect.arrayContaining([
      "users", "sessions", "decks", "rooms", "room_seats", "room_history", "room_presence",
      "bug_reports", "replay_games", "replay_frames", "replay_participants", "replay_notes",
      "analytics_events", "daily_game_players", "deck_plays", "schema_metadata", "schema_migrations",
    ]));
    expect(await tables(db)).not.toContain("replay_events");
  });

  it("accepts an existing database and applies appended migrations once", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS);
    await db.query(
      `INSERT INTO users (username, username_lc, pass_hash, created_at)
       VALUES ('Kept', 'kept', 'hash', 1)`,
    );
    const next = MIGRATIONS.at(-1)!.version + 1;
    const migrations = [...MIGRATIONS, { version: next, sql: "ALTER TABLE users ADD COLUMN last_login_at BIGINT;" }];
    await applyMigrations(db, migrations);
    await applyMigrations(db, migrations);
    expect((await db.query("SELECT username FROM users")).rows).toEqual([{ username: "Kept" }]);
    expect((await db.query("SELECT version FROM schema_migrations ORDER BY version")).rows)
      .toEqual(migrations.map((migration) => ({ version: migration.version })));
  });

  it("upgrades a version 25 database with durable bot matchmaking state", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 25));
    await applyMigrations(db, MIGRATIONS);

    expect((await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'matchmaking_entries'
         AND column_name IN ('mode', 'source_room_code', 'pending_offer_room_code', 'avoided_room_codes')
       ORDER BY column_name`,
    )).rows).toEqual([
      { column_name: "avoided_room_codes" },
      { column_name: "mode" },
      { column_name: "pending_offer_room_code" },
      { column_name: "source_room_code" },
    ]);
    expect(await tables(db)).toEqual(expect.arrayContaining([
      "pending_bot_starts",
      "pending_bot_start_candidates",
      "matchmaking_offers",
    ]));
    expect((await db.query("SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1")).rows)
      .toEqual([{ version: MIGRATIONS.at(-1)!.version }]);
  });

  it("folds the Runechant skip boolean into one token_skip latch", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 50));
    for (const [code, runechant] of [["RUNE01", true], ["NONE01", false]] as const) {
      await db.query(
        `INSERT INTO rooms (code, format, spectators, ruleset_version, version, created_at, status)
         VALUES ($1, 'cc', '[]', 'rules-a', 0, 1, 'open')`,
        [code],
      );
      await db.query(
        `INSERT INTO room_seats (room_code, seat, token_hash, runechant_skip)
         VALUES ($1, 0, 'hash', $2)`,
        [code, runechant],
      );
    }

    await applyMigrations(db, MIGRATIONS);

    expect((await db.query("SELECT room_code, token_skip FROM room_seats ORDER BY room_code")).rows).toEqual([
      { room_code: "NONE01", token_skip: null },
      { room_code: "RUNE01", token_skip: "runechant" },
    ]);
    await expect(db.query("SELECT runechant_skip FROM room_seats")).rejects.toThrow();
    await expect(db.query("UPDATE room_seats SET token_skip = 'aura'")).rejects.toThrow();
  });

  it("widens room seat controllers to self-play without disturbing existing seats", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 65));
    await db.query(
      `INSERT INTO rooms (code, format, spectators, ruleset_version, version, created_at, status)
       VALUES ('SOLO01', 'cc', '[]', 'rules-a', 0, 1, 'open')`,
    );
    await db.query("INSERT INTO room_seats (room_code, seat, token_hash, controller) VALUES ('SOLO01', 0, 'hash', 'human')");
    await db.query("INSERT INTO room_seats (room_code, seat, token_hash, controller) VALUES ('SOLO01', 1, 'hash', 'bot')");
    await expect(db.query("UPDATE room_seats SET controller = 'self' WHERE seat = 1")).rejects.toThrow();

    await applyMigrations(db, MIGRATIONS);

    expect((await db.query("SELECT controller FROM room_seats ORDER BY seat")).rows)
      .toEqual([{ controller: "human" }, { controller: "bot" }]);
    await db.query("UPDATE room_seats SET controller = 'self' WHERE seat = 1");
    await expect(db.query("UPDATE room_seats SET controller = 'robot' WHERE seat = 1")).rejects.toThrow();
    await expect(db.query("UPDATE room_seats SET priority_mode = 'never' WHERE seat = 1")).rejects.toThrow();
  });

  it("adds optional recovery email and cascading recovery tokens to existing accounts", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 51));
    await db.query(
      "INSERT INTO users (username, username_lc, pass_hash, created_at) VALUES ('Old', 'old', 'hash', 1)",
    );

    await applyMigrations(db, MIGRATIONS);

    const { rows } = await db.query("SELECT id, email, email_lc FROM users");
    expect(rows).toEqual([{ id: expect.any(Number), email: null, email_lc: null }]);
    const userId = rows[0].id;
    await db.query(
      "INSERT INTO email_verifications (token_hash, user_id, email, email_lc, expires_at) VALUES ('v', $1, 'A@x.io', 'a@x.io', 9)",
      [userId],
    );
    await db.query(
      "INSERT INTO password_resets (token_hash, user_id, created_at, expires_at) VALUES ('r', $1, 1, 9)",
      [userId],
    );
    await db.query("DELETE FROM users WHERE id = $1", [userId]);
    expect((await db.query("SELECT * FROM email_verifications")).rows).toEqual([]);
    expect((await db.query("SELECT * FROM password_resets")).rows).toEqual([]);
  });

  it("adds candidate skip state to an already-applied version 26 database", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 26));
    expect((await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'pending_bot_start_candidates' AND column_name = 'skipped'`,
    )).rows).toEqual([]);

    await applyMigrations(db, MIGRATIONS);

    expect((await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'pending_bot_start_candidates' AND column_name = 'skipped'`,
    )).rows).toEqual([{ column_name: "skipped" }]);
    expect((await db.query("SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1")).rows)
      .toEqual([{ version: MIGRATIONS.at(-1)!.version }]);
  });

  it("adds durable replay finalization backoff to a version 31 database", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 31));

    await applyMigrations(db, MIGRATIONS);

    expect((await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'replay_games'
         AND column_name IN ('finalization_attempts', 'finalization_retry_at')
       ORDER BY column_name`,
    )).rows).toEqual([
      { column_name: "finalization_attempts" },
      { column_name: "finalization_retry_at" },
    ]);
    expect((await db.query("SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1")).rows)
      .toEqual([{ version: MIGRATIONS.at(-1)!.version }]);
  });

  it("adds private participant replay notes to a version 32 database", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 32));
    expect(await tables(db)).not.toContain("replay_notes");

    await applyMigrations(db, MIGRATIONS);

    expect(await tables(db)).toContain("replay_notes");
    expect((await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'replay_notes'
       ORDER BY ordinal_position`,
    )).rows.map((row) => row.column_name)).toEqual([
      "id",
      "replay_id",
      "user_id",
      "room_version",
      "frame_index",
      "note",
    ]);
  });

  it("adds live spectator identity to a version 33 database", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 33));

    await applyMigrations(db, MIGRATIONS);

    expect((await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'room_presence' AND column_name = 'user_id'`,
    )).rows).toEqual([{ column_name: "user_id" }]);
  });

  it("adds participant-owned replay favorites to a version 34 database", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 34));

    await applyMigrations(db, MIGRATIONS);

    expect((await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'replay_participants' AND column_name = 'favorite'`,
    )).rows).toEqual([{ column_name: "favorite" }]);
  });

  it("adds reporter clarification messages to a version 36 database", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 36));
    await applyMigrations(db, MIGRATIONS);
    await applyMigrations(db, MIGRATIONS);
    expect((await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'bug_reports' AND column_name = 'resolution_message'`,
    )).rows).toEqual([{ column_name: "resolution_message" }]);
  });

  it("adds Starvo to durable pending bot starts", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 28));
    const user = await db.query(
      `INSERT INTO users (username, username_lc, pass_hash, created_at)
       VALUES ('StarvoQueue','starvoqueue','hash',1) RETURNING id`,
    );
    const userId = Number(user.rows[0]!.id);
    await db.query(
      `INSERT INTO matchmaking_entries (user_id, format, deck_id, joined_at)
       VALUES ($1,'cc','precon-asb',1)`,
      [userId],
    );

    await applyMigrations(db, MIGRATIONS);

    await expect(db.query(
      `INSERT INTO pending_bot_starts
        (user_id, format, deck_id, bot, card_pool_mode, requested_at)
       VALUES ($1,'cc','precon-asb','starvo','legal',1)`,
      [userId],
    )).resolves.toMatchObject({ rowCount: 1 });
    expect((await db.query("SELECT bot FROM pending_bot_starts WHERE user_id = $1", [userId])).rows)
      .toEqual([{ bot: "starvo" }]);
  });

  it("repairs the early version 26 pending-bot deck foreign key", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 27));
    await db.query(
      `ALTER TABLE pending_bot_starts
       ADD CONSTRAINT pending_bot_starts_deck_id_fkey
       FOREIGN KEY (deck_id) REFERENCES decks(id) ON DELETE CASCADE`,
    );

    await applyMigrations(db, MIGRATIONS);
    const user = await db.query(
      `INSERT INTO users (username, username_lc, pass_hash, created_at)
       VALUES ('PreconRepair','preconrepair','hash',1) RETURNING id`,
    );
    const userId = Number(user.rows[0]!.id);
    await db.query(
      `INSERT INTO matchmaking_entries (user_id, format, deck_id, joined_at)
       VALUES ($1,'silver-age','precon-sar',1)`,
      [userId],
    );
    await expect(db.query(
      `INSERT INTO pending_bot_starts
        (user_id, format, deck_id, bot, card_pool_mode, requested_at)
       VALUES ($1,'silver-age','precon-sar','briar','legal',1)`,
      [userId],
    )).resolves.toMatchObject({ rowCount: 1 });
  });

  it("repairs a legacy database whose bug reports table is missing", async () => {
    const db = rawDb();
    const repairVersion = MIGRATIONS.at(-1)!.version;
    const legacyMigrations = MIGRATIONS
      .filter((migration) => migration.version < repairVersion)
      .map((migration) => migration.version === 4 ? { ...migration, sql: "" } : migration);
    await applyMigrations(db, legacyMigrations);

    await applyMigrations(db, MIGRATIONS);

    expect(await tables(db)).toContain("bug_reports");
    expect((await db.query(
      "SELECT id FROM bug_reports WHERE reporter_user_id = $1 ORDER BY created_at, id",
      [1],
    )).rows).toEqual([]);
    expect((await db.query("SELECT version FROM schema_migrations WHERE version = $1", [repairVersion])).rows)
      .toEqual([{ version: repairVersion }]);
  });

  it("discards unreleased intent replays when migrating to stored frames", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 7));
    await db.query(
      `INSERT INTO replay_games
        (id, room_code, ruleset_version, format, hero_0_id, hero_1_id,
         winner, status, initial_state, created_at, finished_at, expires_at, frame_count)
       VALUES ('legacy','OLD001','rules-a','cc','H0','H1',NULL,'recording','{}',1,NULL,NULL,NULL)`,
    );
    await db.query(
      `INSERT INTO replay_events (replay_id, sequence, room_version, event)
       VALUES ('legacy',1,1,'{"kind":"intent","seat":0,"intent":{"kind":"pass"}}')`,
    );

    await applyMigrations(db, MIGRATIONS);

    expect((await db.query("SELECT id FROM replay_games")).rows).toEqual([]);
    expect(await tables(db)).toContain("replay_frames");
    expect(await tables(db)).not.toContain("replay_events");
  });

  it("retires Classic Battles rooms, queue entries, replays, and hero columns", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS.filter((migration) => migration.version <= 46));
    const users = [];
    for (const name of ["classic", "constructed"]) {
      const { rows } = await db.query(
        `INSERT INTO users (username, username_lc, pass_hash, created_at)
         VALUES ($1, $1, 'hash', 1) RETURNING id`,
        [name],
      );
      users.push(Number(rows[0]!.id));
    }
    for (const [code, format] of [["CLASSI", "classic-battles"], ["CONSTR", "cc"]] as const) {
      await db.query(
        `INSERT INTO rooms (code, format, spectators, ruleset_version, version, created_at, status)
         VALUES ($1, $2, '[]', 'rules-a', 0, 1, 'open')`,
        [code, format],
      );
      await db.query(
        `INSERT INTO room_seats (room_code, seat, token_hash, hero, deck_id)
         VALUES ($1, 0, 'hash', $2, $3)`,
        [code, format === "cc" ? null : "rhinar", format === "cc" ? "precon-asb" : null],
      );
      await db.query(
        `INSERT INTO replay_games
          (id, room_code, ruleset_version, format, hero_0_id, hero_1_id, status, created_at)
         VALUES ($1, $1, 'rules-a', $2, 'H0', 'H1', 'recording', 1)`,
        [code, format],
      );
      await db.query(
        "INSERT INTO replay_participants (replay_id, user_id, seat) VALUES ($1, $2, 0)",
        [code, users[format === "cc" ? 1 : 0]],
      );
    }
    await db.query(
      `INSERT INTO matchmaking_entries (user_id, format, hero, joined_at, retained_room_code)
       VALUES ($1, 'classic-battles', 'rhinar', 1, 'CLASSI')`,
      [users[0]],
    );
    await db.query(
      `INSERT INTO matchmaking_entries (user_id, format, deck_id, joined_at, retained_room_code)
       VALUES ($1, 'cc', 'precon-asb', 1, 'CONSTR')`,
      [users[1]],
    );
    await db.query(
      `INSERT INTO analytics_events (event_id, event_type, occurred_at, format, game_mode)
       VALUES ('legacy', 'game_completed', 1, 'classic-battles', 'pvp')`,
    );

    await applyMigrations(db, MIGRATIONS);
    await applyMigrations(db, MIGRATIONS);

    expect((await db.query("SELECT code FROM rooms")).rows).toEqual([{ code: "CONSTR" }]);
    expect((await db.query("SELECT room_code FROM room_seats")).rows).toEqual([{ room_code: "CONSTR" }]);
    expect((await db.query("SELECT user_id FROM matchmaking_entries")).rows).toEqual([{ user_id: users[1] }]);
    expect((await db.query("SELECT id FROM replay_games")).rows).toEqual([{ id: "CONSTR" }]);
    expect((await db.query("SELECT replay_id FROM replay_participants")).rows).toEqual([{ replay_id: "CONSTR" }]);
    expect((await db.query("SELECT format FROM matchmaking_locks ORDER BY format")).rows)
      .toEqual([{ format: "cc" }, { format: "silver-age" }]);
    expect((await db.query("SELECT format FROM analytics_events")).rows).toEqual([{ format: "classic-battles" }]);
    await expect(db.query("SELECT hero FROM room_seats")).rejects.toThrow();
    await expect(db.query("SELECT hero FROM matchmaking_entries")).rejects.toThrow();

    await expect(db.query(
      `INSERT INTO rooms (code, format, spectators, ruleset_version, version, created_at, status)
       VALUES ('CLASS2', 'classic-battles', '[]', 'rules-a', 0, 1, 'open')`,
    )).rejects.toThrow();
    await expect(db.query(
      `INSERT INTO replay_games
        (id, room_code, ruleset_version, format, hero_0_id, hero_1_id, status, created_at)
       VALUES ('CLASS2', 'CLASS2', 'rules-a', 'classic-battles', 'H0', 'H1', 'recording', 1)`,
    )).rejects.toThrow();
    await expect(db.query(
      `INSERT INTO matchmaking_entries (user_id, format, joined_at)
       VALUES ($1, 'classic-battles', 1)`,
      [users[0]],
    )).rejects.toThrow();
    await expect(db.query("INSERT INTO matchmaking_locks (format) VALUES ('classic-battles')")).rejects.toThrow();
    // The replaced checks still admit the constructed formats.
    await db.query(
      `INSERT INTO matchmaking_entries (user_id, format, deck_id, joined_at)
       VALUES ($1, 'silver-age', 'precon-sar', 1)`,
      [users[0]],
    );
  });

  it("tunes replay payload toast autovacuum only on real PostgreSQL", async () => {
    const migration = MIGRATIONS.find((candidate) => candidate.version === 56)!;
    const statementsOn = async (serverVersion: string): Promise<string[]> => {
      const statements: string[] = [];
      await migration.apply!({
        query: async (text) => {
          statements.push(text);
          return {
            rows: text === "SHOW server_version" ? [{ server_version: serverVersion }] : [],
            rowCount: null,
          };
        },
      });
      return statements;
    };
    expect(await statementsOn("12.2 (pg-mem)")).toEqual(["SHOW server_version"]);
    const postgres = await statementsOn("16.4");
    expect(postgres).toHaveLength(2);
    expect(postgres[1]).toContain("ALTER TABLE replay_participants SET (");
    expect(postgres[1]).toContain("toast.autovacuum_vacuum_scale_factor = 0.01");
  });

  it("fails with RESET_REQUIRED for unexpected tables or another epoch", async () => {
    const unexpected = rawDb();
    await unexpected.query("CREATE TABLE users (id INTEGER)");
    await expect(applyMigrations(unexpected, MIGRATIONS)).rejects.toMatchObject({ code: "RESET_REQUIRED" });

    const wrong = rawDb();
    await wrong.query("CREATE TABLE schema_metadata (epoch INTEGER PRIMARY KEY)");
    await wrong.query("INSERT INTO schema_metadata (epoch) VALUES (2)");
    await wrong.query("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at BIGINT NOT NULL)");
    await expect(applyMigrations(wrong, MIGRATIONS)).rejects.toBeInstanceOf(ResetRequiredError);
  });

  it("rejects migration gaps and rolls back failed appended migrations", async () => {
    const gap = rawDb();
    await expect(applyMigrations(gap, [{ version: 2, sql: "CREATE TABLE t (id INTEGER)" }]))
      .rejects.toThrow(/migration gap/);

    const db = rawDb();
    await applyMigrations(db, MIGRATIONS);
    const next = MIGRATIONS.at(-1)!.version + 1;
    await expect(applyMigrations(db, [...MIGRATIONS, { version: next, sql: "THIS IS NOT SQL" }]))
      .rejects.toThrow(`migration v${next} failed`);
    expect((await db.query("SELECT version FROM schema_migrations ORDER BY version")).rows)
      .toEqual(MIGRATIONS.map((migration) => ({ version: migration.version })));
  });

  it("cascades users to sessions/decks and rooms to seats/history/presence", async () => {
    const db = rawDb();
    await applyMigrations(db, MIGRATIONS);
    const user = await db.query(
      `INSERT INTO users (username, username_lc, pass_hash, created_at)
       VALUES ('Delete', 'delete', 'hash', 1) RETURNING id`,
    );
    const userId = user.rows[0].id;
    await db.query("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ('s',$1,1)", [userId]);
    await db.query("INSERT INTO decks (id,user_id,name,format,decklist,hero_name,created_at,updated_at) VALUES ('d',$1,'D','cc','{}','H',1,1)", [userId]);
    await db.query(
      `INSERT INTO bug_reports
        (id,reporter_user_id,room_code,room_version,ruleset_version,description,trace,created_at)
       VALUES ('r',$1,'ABC123',1,'rules','description','{}',1)`,
      [userId],
    );
    await db.query("DELETE FROM users WHERE id = $1", [userId]);
    expect((await db.query("SELECT * FROM sessions")).rows).toEqual([]);
    expect((await db.query("SELECT * FROM decks")).rows).toEqual([]);
    expect((await db.query("SELECT * FROM bug_reports")).rows).toEqual([]);
  });
});
