export function deprecate(message, test) {
  if (!test) {
    console.warn(`DEPRECATION: ${message}`);
  }
}

export function warn(message, test) {
  if (!test) {
    console.warn(`WARNING: ${message}`);
  }
}
