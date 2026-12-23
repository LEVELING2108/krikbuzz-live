import { vi } from "vitest";

/** Stands in for the browser's WebSocket. Every socket opened is kept, newest last, to drive from a test. */
export class FakeSocket {
  static opened: FakeSocket[] = [];
  static get last(): FakeSocket {
    const socket = FakeSocket.opened.at(-1);
    if (!socket) throw new Error("No socket was opened");
    return socket;
  }

  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  closed = false;

  constructor(public url: string) {
    FakeSocket.opened.push(this);
  }

  /** The server accepts the connection. */
  open() {
    this.onopen?.();
  }

  /** The server sends a message. */
  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  /** The connection drops, or the server closes it. */
  drop(code = 1006, reason = "") {
    this.closed = true;
    this.onclose?.({ code, reason });
  }

  close() {
    this.closed = true;
  }
}

export function fakeSockets() {
  FakeSocket.opened = [];
  vi.stubGlobal("WebSocket", FakeSocket);
}
