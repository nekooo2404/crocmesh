export interface BrowserCapabilities {
  webCrypto: boolean;
  webRTC: boolean;
  fileSystemAccess: boolean;
  opfs: boolean;
  streams: boolean;
}

export function detectBrowserCapabilities(): BrowserCapabilities {
  const g = globalThis as typeof globalThis & {
    showSaveFilePicker?: unknown;
  };

  return {
    webCrypto: typeof g.crypto !== 'undefined' && typeof g.crypto.subtle !== 'undefined',
    webRTC: typeof g.RTCPeerConnection !== 'undefined',
    fileSystemAccess: typeof g.showSaveFilePicker === 'function',
    opfs:
      typeof g.navigator !== 'undefined' &&
      typeof g.navigator.storage !== 'undefined' &&
      typeof g.navigator.storage.getDirectory === 'function',
    streams: typeof g.ReadableStream !== 'undefined' && typeof g.WritableStream !== 'undefined',
  };
}
