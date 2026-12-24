/** Zotero's own questions, answered by the test. No window opens. */
export interface Question {
  text: string;
  /** The labels of buttons 0, 1 and 2; null for one that is not there. */
  buttons: (string | null)[];
  /** The number of the button that Enter presses. */
  usual: number;
}

export class Prompts {
  readonly questions: Question[] = [];
  readonly alerts: string[] = [];
  private readonly restore: () => void;

  /** `answer` gives the number of the button; closing the window gives 1. */
  constructor(answer: (question: Question, number: number) => number) {
    const own = Object.getOwnPropertyDescriptor(globalThis, "Services");
    const services = Services;
    const { prompt } = services;
    const confirmEx = (
      ...[, , text, flags, ...labels]: Parameters<typeof prompt.confirmEx>
    ) => {
      const position = (n: number) => (flags >>> (8 * n)) & 0xff;
      const question: Question = {
        text,
        buttons: [0, 1, 2].map((n) =>
          position(n) ? String(labels[n] ?? "") : null,
        ),
        usual:
          flags & prompt.BUTTON_POS_2_DEFAULT!
            ? 2
            : flags & prompt.BUTTON_POS_1_DEFAULT!
              ? 1
              : 0,
      };
      this.questions.push(question);
      return answer(question, this.questions.length);
    };
    // Not a Proxy of the service itself: its members cannot be answered otherwise.
    const mine = new Proxy({} as typeof prompt, {
      get: (_, name) => {
        if (name === "confirmEx") return confirmEx;
        if (name === "alert")
          return (_window: unknown, _title: string, text: string) =>
            void this.alerts.push(text);
        const value: unknown = Reflect.get(prompt, name, prompt);
        if (typeof value === "function")
          return () => {
            throw new Error(`The test answers no ${String(name)}`);
          };
        return value;
      },
    });
    Object.defineProperty(globalThis, "Services", {
      configurable: true,
      value: new Proxy({} as typeof services, {
        get: (_, name) =>
          name === "prompt"
            ? mine
            : (Reflect.get(services, name, services) as unknown),
      }),
    });
    this.restore = () => {
      if (own) Object.defineProperty(globalThis, "Services", own);
      else Reflect.deleteProperty(globalThis, "Services");
    };
  }

  end(): void {
    this.restore();
  }
}
