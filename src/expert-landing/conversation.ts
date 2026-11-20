/** Loops the illustrative hero chat. Without scripts the full transcript stays static and scrollable. */
class Restart extends Error {}

const figure = document.querySelector<HTMLElement>('.conversation');
if (figure) play(figure);

function play(figure: HTMLElement): void {
  const viewport = figure.querySelector<HTMLElement>('.conversation-window')!;
  const steps = Array.from(viewport.querySelectorAll<HTMLElement>('[data-step]'));
  const composer = figure.querySelector<HTMLElement>('.composer-text')!;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let visible = true;
  let generation = 0;

  // Durations in milliseconds. Each incoming message sets the length of its typing indicator.
  const timing = { startDelay: 180, endHold: 1800, perCharacterTyped: 17.5, beforeSend: 157.5, readingPerCharacter: 17.5, minimumReading: 800 };

  // Time is measured on the real clock and only advances while the conversation is on screen; a language change restarts the scene.
  // Resolves with the visible time actually elapsed, which can exceed the request by up to one tick.
  const wait = (milliseconds: number, run: number): Promise<number> => new Promise((resolve, reject) => {
    let remaining = milliseconds;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      const elapsed = now - last;
      last = now;
      if (run !== generation) { clearInterval(timer); reject(new Restart()); return; }
      if (!visible || document.hidden) return;
      remaining -= elapsed;
      if (remaining <= 0) { clearInterval(timer); resolve(milliseconds - remaining); }
    }, 16);
  });
  // Readers get time proportional to each message before the next one arrives.
  const reading = (element: HTMLElement): number => Math.max(timing.minimumReading, element.textContent.trim().length * timing.readingPerCharacter);
  // Bring a new message into view, showing its beginning when it is taller than the window.
  const reveal = (element: HTMLElement): void => {
    const top = viewport.scrollTop + element.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 12;
    viewport.scrollTo({ top: Math.min(top, viewport.scrollHeight - viewport.clientHeight), behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  };

  async function typeMessage(message: string, run: number): Promise<void> {
    // A frame can span more than one character, so each frame shows every character due by then.
    let typing = 0;
    let typed = 0;
    while (typed < message.length) {
      typing += await wait(16, run);
      typed = Math.min(message.length, Math.max(typed + 1, Math.floor(typing / timing.perCharacterTyped)));
      composer.textContent = message.slice(0, typed);
    }
    await wait(timing.beforeSend, run);
    composer.textContent = '';
  }

  async function conversation(run: number): Promise<void> {
    for (const step of steps) step.dataset.state = 'hidden';
    viewport.scrollTop = 0;
    composer.textContent = '';
    await wait(timing.startDelay, run);

    for (const step of steps) {
      const draft = step.querySelector('[data-compose]');
      if (draft) {
        await typeMessage(draft.textContent, run);
      } else {
        step.dataset.state = 'typing';
        reveal(step);
        await wait(Number(step.dataset.typing), run);
      }
      step.dataset.state = 'shown';
      reveal(step);
      await wait(reading(step), run);
    }
    await wait(timing.endHold, run);
  }

  async function loop(): Promise<void> {
    for (;;) {
      try {
        await conversation(generation);
      } catch (error) {
        if (!(error instanceof Restart)) throw error;
      }
    }
  }

  new IntersectionObserver(entries => { visible = entries.some(entry => entry.isIntersecting); }).observe(figure);
  document.addEventListener('askhuman:languagechange', () => { generation += 1; });
  figure.classList.add('is-animated');
  void loop();
}
