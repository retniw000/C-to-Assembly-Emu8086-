export class CompileError extends Error {
  line: number;
  col: number;

  constructor(line: number, col: number, message: string) {
    super(`Line ${line}: ${message}`);
    this.line = line;
    this.col = col;
  }
}
