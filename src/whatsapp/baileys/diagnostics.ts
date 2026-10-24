import type { WASocket } from '@whiskeysockets/baileys';

const methods = ['log', 'info', 'warn', 'error', 'debug', 'dir', 'dirxml', 'table', 'trace'] as const;

/** Only fixed labels leave the dependency boundary; never serialize logger objects. */
export function baileysLogDiagnostic(args: readonly unknown[]) {
  if (args.includes('failed to ack notification')) return 'BAILEYS_NOTIFICATION_ACK_FAILED';
  if (args.includes('error in pairing')) return 'BAILEYS_PAIRING_FAILED';
  if (args.includes('error in validating connection')) return 'BAILEYS_HANDSHAKE_FAILED';
  if (args.includes('stream errored out')) return 'BAILEYS_STREAM_ERROR';
  return 'BAILEYS_DEPENDENCY_DIAGNOSTIC';
}

/** Observe registration stages without copying notification payloads or QR material. */
export function observeBaileysPairing(socket: Pick<WASocket, 'ws'>, emit: (code: string) => void) {
  socket.ws.on('CB:notification,type:companion_reg_refresh', () => emit('BAILEYS_COMPANION_REG_REFRESH'));
  socket.ws.on('CB:iq,,pair-success', () => emit('BAILEYS_PAIR_SUCCESS'));
}

/** libsignal bypasses the socket logger and can print session keys. The isolated CLI owns this console. */
export function protectBaileysConsole(target: Console, emit: (level: string) => void) {
  const originals = methods.map(method => ({ method, descriptor: Object.getOwnPropertyDescriptor(target, method) }));
  for (const method of methods) target[method] = () => emit(method);
  return () => {
    for (const { method, descriptor } of originals) {
      if (descriptor) Object.defineProperty(target, method, descriptor);
      else Reflect.deleteProperty(target, method);
    }
  };
}
