/**
 * The language picker of every portal page (the landing's component). Choosing a language submits its form, which returns to the
 * same page with its own parameters and `lang`; the server renders the page in that language and remembers the choice. Every page
 * script imports this file, so a page still carries exactly one external script. Without JavaScript the form has its own button.
 */
const picker = document.querySelector<HTMLSelectElement>('.language-picker select');
picker?.addEventListener('change', () => picker.form?.requestSubmit());
