export class WecomError extends Error {
  constructor(public readonly code: string, message: string) { super(message); }
  toJSON() { return { ok: false, code: this.code, message: this.message }; }
}
export function checkCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new WecomError('CANCELLED', '读取已取消。');
}
