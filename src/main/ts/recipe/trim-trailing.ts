/** Removes every trailing `char`. Unlike `/x+$/`, a long run in the middle costs one pass. */
export function trimTrailing(value: string, char: string): string {
  let end = value.length
  while (end > 0 && value[end - 1] === char) end--
  return end === value.length ? value : value.slice(0, end)
}
