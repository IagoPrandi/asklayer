const methods = ['log', 'info', 'warn', 'error', 'debug', 'dir', 'dirxml', 'table', 'trace'] as const;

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
