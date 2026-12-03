// Reset the admin password in the live (Turso) database.
// Put this file in server/scripts/ and run from the server folder:
//   node --env-file=.env scripts/reset-admin-password.js

import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { stdin, stdout } from "node:process";

import db from "../src/config/database.js";
import { hashPassword } from "../src/utils/passwords.js";

let muted = false;

const output = new Writable({
  write(chunk, encoding, callback) {
    if (!muted) stdout.write(chunk, encoding);
    callback();
  },
});

const terminal = createInterface({ input: stdin, output, terminal: true });

async function askPassword(label) {
  stdout.write(label);
  muted = true;
  try {
    return await terminal.question("");
  } finally {
    muted = false;
    stdout.write("\n");
  }
}

try {
  const { rows: admins } = await db.execute(
    "SELECT id, username FROM admins ORDER BY id",
  );

  if (admins.length === 0) {
    throw new Error("No admin account found in the database.");
  }

  console.log("Admin accounts:");
  for (const admin of admins) console.log(`  - ${admin.username}`);

  let admin = admins[0];

  if (admins.length > 1) {
    const name = (await terminal.question("Which username to reset? "))
      .trim()
      .toLowerCase();
    admin = admins.find((a) => a.username === name);
    if (!admin) throw new Error(`No admin named "${name}".`);
  } else {
    console.log(`Resetting password for "${admin.username}".`);
  }

  const password = await askPassword("New password (12+ characters): ");
  const confirmation = await askPassword("Confirm new password: ");

  if (password.length < 12 || password.length > 256) {
    throw new Error("Use a password between 12 and 256 characters.");
  }
  if (password !== confirmation) {
    throw new Error("Passwords do not match.");
  }

  const passwordHash = await hashPassword(password);

  await db.batch(
    [
      {
        sql: "UPDATE admins SET password_hash = ? WHERE id = ?",
        args: [passwordHash, admin.id],
      },
      // Log out every existing session for this admin.
      { sql: "DELETE FROM sessions WHERE admin_id = ?", args: [admin.id] },
      // Lift any lockout from earlier failed login attempts.
      "DELETE FROM login_attempts",
    ],
    "write",
  );

  console.log(
    `\nPassword updated for "${admin.username}". You can log in now.`,
  );
} catch (error) {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
} finally {
  terminal.close();
  db.close();
}
