import { Client } from "pg";

const raw = process.env.CREATOR_INCENTIVES_TEST_DATABASE_URL;
const token = process.env.CREATOR_INCENTIVES_TEST_OWNER;
if (!raw || raw !== process.env.DATABASE_URL || !token || !/^[a-f0-9-]{36}$/.test(token)) {
  throw new Error("Creator incentives DB tests require the disposable runner URL and owner sentinel");
}
const url = new URL(raw);
if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || !url.port
  || url.username !== "creator_qa" || !/^\/narra_creator_test_[a-z0-9]+$/.test(url.pathname)
  || url.hash || !["", "?schema=public&connect_timeout=3"].includes(url.search)) {
  throw new Error("Refusing non-disposable creator incentives database");
}
const client = new Client({ connectionString: raw, connectionTimeoutMillis: 3000 });
await client.connect();
try {
  const result = await client.query<{ database: string; address: string; version: string; token: string }>(
    `SELECT current_database() AS database, host(inet_server_addr()) AS address,
            current_setting('server_version_num') AS version, token::text
       FROM "_creator_incentives_test"."owner" WHERE token = $1::uuid`,
    [token],
  );
  if (result.rowCount !== 1 || result.rows[0].database !== url.pathname.slice(1)
    || !result.rows[0].address || Number(result.rows[0].version) < 170000) {
    throw new Error("Database server or ownership sentinel did not match");
  }
  // Files run serially; preserve the separate upgrade fixture and reset only the
  // test-owned incentive state between modules in the fresh disposable DB.
  await client.query(`TRUNCATE "CreatorConfig", "CreatorLedger", "CreatorAudit", "CreatorLike",
    "CreatorPublication", "CreatorFirstPublication", "CreatorMilestone", "CreatorSuspension"`);
} finally {
  await client.end();
}
