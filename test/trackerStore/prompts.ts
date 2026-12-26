/**
 * Stands in for the two functions of `Services.prompt` that the plugin calls, `confirmEx`
 * and `alert`. The test answers, and no window opens. It shows what the plugin asks for
 * and not what the user sees: runtimeQuestions.test.ts opens the real windows. A call
 * whose buttons Zotero would not show is refused.
 */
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
  /** Runs while the user reads a message. When it throws, nobody has seen the message. */
  onAlert?: (text: string) => void;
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
      // Zotero 10 (Prompter.sys.mjs, `confirmEx`) takes the label of a button only where
      // each button before it has one: of a first and a third label it shows the first.
      const { buttons } = question;
      const shown = buttons.findIndex((label) => !label);
      if (shown === 0 || (shown > 0 && buttons.slice(shown).some(Boolean)))
        throw new Error(
          `Zotero does not show these buttons: ${JSON.stringify(buttons)}`,
        );
      this.questions.push(question);
      return answer(question, this.questions.length);
    };
    // Not a Proxy of the service itself: its members cannot be answered otherwise.
    const mine = new Proxy({} as typeof prompt, {
      get: (_, name) => {
        if (name === "confirmEx") return confirmEx;
        if (name === "alert")
          return (_window: unknown, _title: string, text: string) => {
            this.onAlert?.(text);
            this.alerts.push(text);
          };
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
