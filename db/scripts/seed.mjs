import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const seedsDir = path.resolve(__dirname, "../seeds");

const DEMO_USERS = [
  { email: "customer@fincore.sim", role: "CUSTOMER", fullName: "Demo Customer", countryCode: "US" },
  { email: "support@fincore.sim", role: "SUPPORT_AGENT", fullName: "Demo Support Agent", countryCode: "US" },
  { email: "analyst@fincore.sim", role: "OPERATIONS_ANALYST", fullName: "Demo Operations Analyst", countryCode: "US" },
  { email: "finance@fincore.sim", role: "FINANCE_ADMIN", fullName: "Demo Finance Admin", countryCode: "US" },
  { email: "admin@fincore.sim", role: "PLATFORM_ADMIN", fullName: "Demo Platform Admin", countryCode: "US" },
];

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL is required to run seeds.");
    process.exit(1);
  }

  let pg;
  let bcrypt;
  try {
    pg = await import("pg");
    bcrypt = await import("bcryptjs");
  } catch {
    console.error("Required packages ('pg', 'bcryptjs') not installed. Run 'npm install' first.");
    process.exit(1);
  }

  const client = new pg.default.Client({ connectionString: databaseUrl });
  await client.connect();

  try {
    const files = fs
      .readdirSync(seedsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    for (const file of files) {
      const sql = fs.readFileSync(path.join(seedsDir, file), "utf8");
      console.log(`[SEED] ${file}`);
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }

    const demoPasswordHash = await bcrypt.default.hash("FinCoreSim123!", 10);
    for (const demo of DEMO_USERS) {
      await client.query("BEGIN");
      try {
        const res = await client.query(
          `INSERT INTO users (email, password_hash, role)
           VALUES ($1, $2, $3)
           ON CONFLICT (email) DO NOTHING
           RETURNING id`,
          [demo.email, demoPasswordHash, demo.role]
        );
        if (res.rows[0]?.id) {
          await client.query(
            `INSERT INTO user_profiles (user_id, full_name, country_code)
             VALUES ($1, $2, $3)
             ON CONFLICT (user_id) DO NOTHING`,
            [res.rows[0].id, demo.fullName, demo.countryCode]
          );
          console.log(`[SEED] Created synthetic ${demo.role}: ${demo.email}`);
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }

    console.log("All SQL and synthetic role seeds executed successfully.");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("Seeding failed:", err);
  process.exit(1);
});
