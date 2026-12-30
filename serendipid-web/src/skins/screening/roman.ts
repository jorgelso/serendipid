const PARTS: [number, string][] = [
  [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
];

/** 4 becomes "IV". For the short runs this style numbers: sections and picks. */
export function roman(value: number): string {
  let rest = value;
  let out = "";
  for (const [size, sign] of PARTS) {
    while (rest >= size) {
      out += sign;
      rest -= size;
    }
  }
  return out;
}
