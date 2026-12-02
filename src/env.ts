// Loads server/.env before anything else reads process.env. Imported first in main.ts.
try {
  process.loadEnvFile();
} catch {
  // no .env file: rely on the real environment
}
