/**
 * Minimal structured logger. Cloud Run sends stdout to Cloud Logging, which
 * reads one JSON object per line and uses the "severity" field for log level.
 */
type Severity = "DEBUG" | "INFO" | "WARNING" | "ERROR";

function write(severity: Severity, message: string, fields: Record<string, unknown> = {}): void {
  if (process.env.NODE_ENV === "test" && severity !== "ERROR") return;
  const line = JSON.stringify({ severity, message, time: new Date().toISOString(), ...fields });
  (severity === "ERROR" ? process.stderr : process.stdout).write(`${line}\n`);
}

export const log = {
  info: (m: string, f?: Record<string, unknown>) => write("INFO", m, f),
  warn: (m: string, f?: Record<string, unknown>) => write("WARNING", m, f),
  error: (m: string, f?: Record<string, unknown>) => write("ERROR", m, f),
};

/** Keep logs useful without storing full phone numbers: 31612345678 -> 316****678 */
export function maskPhone(phone: string): string {
  return phone.length > 6 ? `${phone.slice(0, 3)}****${phone.slice(-3)}` : "****";
}
