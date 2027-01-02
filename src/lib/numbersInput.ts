import { normalizeDigits } from './digits';

export interface ParsedNumbers {
  numbers: number[];
  invalid: string[];
}

/**
 * Reads family numbers typed by hand: "1, 5, 7-12" or "3 4 9 إلى 11".
 * Accepts Arabic digits and separators (، , ; space, new line). Ranges use - – — or "إلى".
 */
export function parseFamilyNumbers(text: string): ParsedNumbers {
  const clean = normalizeDigits(text)
    .replace(/[–—]/g, '-')
    .replace(/\s*(?:إلى|الى)\s*/g, '-');
  const tokens = clean.split(/[\s,،;؛\n]+/).filter(Boolean);

  const seen = new Set<number>();
  const numbers: number[] = [];
  const invalid: string[] = [];
  const add = (n: number) => {
    if (!seen.has(n)) {
      seen.add(n);
      numbers.push(n);
    }
  };

  for (const token of tokens) {
    const range = /^(\d+)-(\d+)$/.exec(token);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      if (a >= 1 && b >= a && b - a <= 1000) {
        for (let n = a; n <= b; n++) add(n);
      } else {
        invalid.push(token);
      }
    } else if (/^\d+$/.test(token) && Number(token) >= 1) {
      add(Number(token));
    } else {
      invalid.push(token);
    }
  }
  return { numbers, invalid };
}
