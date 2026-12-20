// One structured line per event, so a failed run can be found and read in the host's logs.
// Never pass a key, a token or a request header to this.
export function logEvent(event: string, fields: Record<string, string | number | boolean | null> = {}): void {
  console.error(JSON.stringify({ event, ...fields }));
}
