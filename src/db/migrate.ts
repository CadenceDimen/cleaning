import { config } from "dotenv";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { readFileSync } from "node:fs";
import { join } from "node:path";

config();

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool);

  console.log("Running Drizzle migrations...");
  await migrate(db, { migrationsFolder: "./drizzle" });

  // RLS + btree_gist extension live in a raw SQL file Drizzle can't express.
  const rlsSql = readFileSync(join(__dirname, "rls.sql"), "utf-8");
  console.log("Applying RLS policies and extensions...");
  await pool.query(rlsSql);

  console.log("Done.");
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
