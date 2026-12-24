import "dotenv/config";

export function getTestDatabaseUrl() {
  const useCurrentDatabase = process.env.MUEBLES_TEST_USE_CURRENT_DB === "YES";
  const url = useCurrentDatabase ? process.env.DATABASE_URL : process.env.MUEBLES_TEST_DATABASE_URL;
  if (
    process.env.NODE_ENV === "production" ||
    process.env.VERCEL_ENV === "production" ||
    !url ||
    (useCurrentDatabase && process.env.MUEBLES_TEST_DATABASE_URL) ||
    (!useCurrentDatabase && (url === process.env.DATABASE_URL || url === process.env.DIRECT_URL))
  ) throw new Error("Test database guard rejected execution");
  const target = new URL(url);
  if (!["postgres:", "postgresql:"].includes(target.protocol)) {
    throw new Error("Expected PostgreSQL test URL");
  }
  const projectRef = (value: URL) =>
    value.hostname.match(/^db\.([a-z0-9]+)\.supabase\.co$/)?.[1] ??
    value.username.match(/^postgres\.([a-z0-9]+)$/)?.[1];
  const testRef = projectRef(target);
  if (!testRef || process.env.MUEBLES_TEST_DATA_CONFIRM !== `TEST_ONLY:${testRef}`) {
    throw new Error("Explicit test project confirmation is required");
  }
  for (const candidate of [process.env.DATABASE_URL, process.env.DIRECT_URL]) {
    if (!candidate) continue;
    const current = new URL(candidate);
    const currentRef = projectRef(current);
    const sameProject = (currentRef && testRef === currentRef) ||
      (target.hostname === current.hostname && target.pathname === current.pathname && target.username === current.username);
    if (useCurrentDatabase ? !sameProject : sameProject) {
      throw new Error(useCurrentDatabase ? "Application URLs refer to different projects" : "Test URL points to the application's database");
    }
  }
  return url;
}
