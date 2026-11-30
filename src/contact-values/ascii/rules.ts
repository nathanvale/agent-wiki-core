export function isAsciiDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

export function isAsciiLetter(ch: string): boolean {
  return (ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z");
}
