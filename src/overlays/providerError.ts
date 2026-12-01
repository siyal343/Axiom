export function redactProviderDetails(raw: string): string {
  return raw
    .replace(/\bsk-[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/\bAIza[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/(Bearer\s+)[^\s"',}]+/gi, "$1[redacted]")
    .replace(/((?:["']?(?:api[\s_-]?key|access[_-]?token|token|secret|password|authorization)["']?|[?&]key)\s*[:=]\s*["']?)[^\s"'&,}]+/gi, "$1[redacted]")
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[redacted]@");
}

export function describeProviderError(error: { code: string; message: string }, context = "AI answers"): { message: string; details: string } {
  const raw = error.message;
  let message = "could not complete the request. Check the provider settings and try again.";
  if (error.code === "PROVIDER_AUTH" || /\b(?:401|403)\b/.test(raw)) {
    message = "could not authenticate. Check the API key and its access to the selected model.";
  } else if (/\b429\b|rate.?limit|quota/i.test(raw)) {
    message = "hit the provider's usage limit. Check your quota or wait before trying again.";
  } else if (/\b404\b|model.*(?:not found|unavailable)/i.test(raw)) {
    message = "could not find the selected model or API endpoint. Check the model ID and Base URL.";
  } else if (/max_tokens|token.*(?:limit|budget)|internal reasoning/i.test(raw)) {
    message = "ran out of output tokens before answering. Increase Max Tokens in Advanced settings or choose another model.";
  } else if (/timed?\s*out|timeout/i.test(raw)) {
    message = "timed out. Check the connection and try again; thinking models may need longer.";
  } else if (/\b5\d\d\b|PROVIDER_NETWORK|network|connect|dns/i.test(`${error.code} ${raw}`)) {
    message = "could not reach the provider. Check the connection, service availability, and Base URL.";
  }
  return { message: `${context} ${message}`, details: redactProviderDetails(raw) };
}
