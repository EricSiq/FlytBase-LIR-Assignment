import { createWriteStream, type WriteStream } from 'node:fs';

export class SourceEvidenceWriter {
  private stream: WriteStream;
  private buffered = 0;
  private closed = false;
  logLoss = false;
  lossReason: string | null = null;

  constructor(filePath: string, private readonly maxBuffered = 4096) {
    this.stream = createWriteStream(filePath, { flags: 'a', mode: 0o600 });
    this.stream.on('error', (err) => {
      this.logLoss = true;
      this.lossReason = `write-error:${err.message}`;
    });
  }

  write(record: Record<string, unknown>): boolean {
    if (this.closed || this.logLoss) return false;
    if (this.buffered >= this.maxBuffered) {
      this.logLoss = true;
      this.lossReason = 'buffer-overflow';
      return false;
    }
    const ok = this.stream.write(`${JSON.stringify(record)}\n`);
    if (!ok) {
      this.buffered += 1;
      this.stream.once('drain', () => {
        this.buffered = Math.max(0, this.buffered - 1);
      });
    }
    return true;
  }

  close(): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.closed = true;
    return new Promise((resolve) => this.stream.end(() => resolve()));
  }
}
