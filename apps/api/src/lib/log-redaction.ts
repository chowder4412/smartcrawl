const confidential =
  /^(?:headers|requestheaders|responseheaders|authorization|proxy-authorization|cookie|set-cookie|signature(?:-input)?|privatekey|password|token|api[_-]?key|ciphertext)$/i;
export function redactLogValue(key: string, value: unknown) {
  if (confidential.test(key)) return "[redacted]";
  if (typeof value !== "string") return value;
  return value
    .replace(/\bBearer\s+[^\s,;"]+/gi, "Bearer [redacted]")
    .replace(/(https?:\/\/)[^\s/?#]*@/gi, "$1[redacted]@")
    .replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/gi, "$1?[redacted]");
}
