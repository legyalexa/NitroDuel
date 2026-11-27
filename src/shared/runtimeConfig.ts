interface NitroDuelDesktopBridge {
  wsUrl?: string;
  serverOrigin?: string;
  isDesktop?: boolean;
}

function getBridge(): NitroDuelDesktopBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { __NITRODUEL_DESKTOP__?: NitroDuelDesktopBridge })
    .__NITRODUEL_DESKTOP__;
}

export function isNativeDesktop(): boolean {
  return Boolean(getBridge()?.isDesktop);
}

export function getWebSocketUrl(): string {
  const override = getBridge()?.wsUrl;
  if (override) {
    try {
      const parsed = new URL(override);
      if (parsed.protocol === 'ws:' || parsed.protocol === 'wss:') {
        return parsed.toString();
      }
    } catch {
      // Fall back to current location
    }
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

export function getShareBaseUrl(): string {
  const origin = getBridge()?.serverOrigin;
  if (origin) {
    try {
      const parsed = new URL(origin);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // Fall back to current location
    }
  }
  return window.location.origin;
}
