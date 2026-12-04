// Whole classroom-style programs, run end to end in both templates.
import { describe, expect, test } from 'vitest';
import { run, TEMPLATES } from './helpers';

describe.each(TEMPLATES)('classroom programs (%s)', (t) => {
  test('sum and average of three numbers', () => {
    const c = `#include <stdio.h>
int a, b, c, sum, avg;
printf("Enter 3 numbers:\\n");
scanf("%d", &a);
scanf("%d", &b);
scanf("%d", &c);
sum = a + b + c;
avg = sum / 3;
printf("Sum = %d\\nAverage = %d\\n", sum, avg);`;
    expect(run(c, '10\r20\r-3\r', t)).toBe('Enter 3 numbers:\r\n10\r\n20\r\n-3\r\nSum = 27\r\nAverage = 9\r\n');
  });

  test('largest of three', () => {
    const c = `int x, y, z, big;
scanf("%d %d %d", &x, &y, &z);
big = x;
if (y > big) big = y;
if (z > big) big = z;
printf("Largest: %d", big);`;
    expect(run(c, '4\r19\r7\r', t)).toBe('4\r\n19\r\n7\r\nLargest: 19');
  });

  test('multiplication table', () => {
    const c = `int n, i;
scanf("%d", &n);
for (i = 1; i <= 10; i++) {
  printf("%d x %d = %d\\n", n, i, n * i);
}`;
    const expected = Array.from({ length: 10 }, (_, k) => `7 x ${k + 1} = ${7 * (k + 1)}\r\n`).join('');
    expect(run(c, '7\r', t)).toBe('7\r\n' + expected);
  });

  test('reverse a number', () => {
    const c = `int main() {
  int num, rev = 0;
  printf("Number: ");
  scanf("%d", &num);
  while (num != 0) {
    rev = rev * 10 + num % 10;
    num /= 10;
  }
  printf("Reversed: %d\\n", rev);
  return 0;
}`;
    expect(run(c, '1234\r', t)).toBe('Number: 1234\r\nReversed: 4321\r\n');
  });

  test('count vowels in a full line', () => {
    const c = `char s[50];
int i, count = 0;
printf("Text: ");
gets(s);
for (i = 0; s[i] != '\\0'; i++) {
  char ch = s[i];
  if (ch == 'a' || ch == 'e' || ch == 'i' || ch == 'o' || ch == 'u' ||
      ch == 'A' || ch == 'E' || ch == 'I' || ch == 'O' || ch == 'U')
    count++;
}
printf("Vowels: %d\\n", count);`;
    expect(run(c, 'Hello Emu Eight\r', t)).toBe('Text: Hello Emu Eight\r\nVowels: 6\r\n');
  });

  test('bubble sort with a swap function using globals', () => {
    const c = `int a[6] = {5, -2, 9, 0, 3, 1};
int n = 6;
void sort() {
  int i, j, tmp;
  for (i = 0; i < n - 1; i++)
    for (j = 0; j < n - 1 - i; j++)
      if (a[j] > a[j + 1]) { tmp = a[j]; a[j] = a[j + 1]; a[j + 1] = tmp; }
}
int k;
sort();
for (k = 0; k < n; k++) printf("%d ", a[k]);`;
    expect(run(c, '', t)).toBe('-2 0 1 3 5 9 ');
  });
});
