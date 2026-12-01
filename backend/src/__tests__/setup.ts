// Runs before every test file, ahead of any app import.
//
// Integration tests only ever talk to TEST_DATABASE_URL. DATABASE_URL is
// overwritten (or removed) here so a developer's real database in .env can
// never be touched by a test run.
if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
} else {
  delete process.env.DATABASE_URL;
}

process.env.LOG_LEVEL = "silent";
process.env.INTEGRATIONS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.INTERNAL_API_KEY = "test-internal-key";
