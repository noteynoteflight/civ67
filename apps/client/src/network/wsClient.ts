import type { ClientWsMessage, ServerWsMessage } from '@veka/protocol';

export class VekaWsClient {
  private ws: WebSocket | null = null;
  private token: string;
  private onMessage: (msg: ServerWsMessage) => void;
  private onStatus: (connected: boolean) => void;
  private closedManually = false;
  private reconnectTimer: number | null = null;

  constructor(
    token: string,
    onMessage: (msg: ServerWsMessage) => void,
    onStatus: (connected: boolean) => void,
  ) {
    this.token = token;
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.connect();
  }

  private connect(): void {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws?token=${encodeURIComponent(this.token)}`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.onStatus(true);
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as ServerWsMessage;
        this.onMessage(msg);
      } catch {
        // ignore malformed message
      }
    };

    ws.onclose = (ev) => {
      this.onStatus(false);
      this.ws = null;
      if (this.closedManually || ev.code === 4001 || ev.code === 4003) return;
      this.reconnectTimer = window.setTimeout(() => this.connect(), 2000);
    };

    ws.onerror = () => {
      // close handler handles retry
    };
  }

  send(msg: ClientWsMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  close(): void {
    this.closedManually = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
