/** Lazy, typed factories. Existing consumers keep a nonoptional service facade. */
export class ModuleContainer<T extends object> {
  private readonly values = new Map<keyof T, unknown>();
  private readonly constructing = new Set<keyof T>();
  private closed = false;
  readonly services: T;

  constructor(factories: { [K in keyof T]: () => T[K] }) {
    this.services = {} as T;
    for (const name of Object.keys(factories) as Array<keyof T>) {
      Object.defineProperty(this.services, name, {
        enumerable: true,
        get: () => {
          // Existing services remain accessible during dependent cleanup. Sealing
          // prevents new construction, rather than invalidating live resources.
          if (this.values.has(name)) return this.values.get(name);
          if (this.closed) throw new Error("PROJECT_CLOSED: " + String(name));
          if (this.constructing.has(name))
            throw new Error("MODULE_DEPENDENCY_CYCLE: " + String(name));
          this.constructing.add(name);
          try {
            const value = factories[name]();
            // Cache only successful construction; a failed factory can retry.
            this.values.set(name, value);
            // Concurrent callers share pending imports. A failed import can be retried.
            if (value instanceof Promise)
              void value.catch(() => {
                if (this.values.get(name) === value) this.values.delete(name);
              });
            return value;
          } finally {
            this.constructing.delete(name);
          }
        },
      });
    }
  }

  initialized(): string[] {
    return [...this.values.keys()].map(String);
  }
  seal(): void {
    this.closed = true;
  }
}

/** Method receiver for tool callbacks only. Construction is postponed until a handler
 * reads a member. Bind against the actual service so private fields still work. */
export function deferredReceiver<T extends object>(factory: () => T): T {
  let service: T | undefined;
  return new Proxy({} as T, {
    get(_target, key) {
      const instance = (service ??= factory());
      const member = Reflect.get(instance, key, instance);
      return typeof member === "function" ? member.bind(instance) : member;
    },
    set(_target, key, value) {
      const instance = (service ??= factory());
      return Reflect.set(instance, key, value, instance);
    },
  });
}
