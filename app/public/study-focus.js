const studyPages = new Set(['today', 'lesson', 'diagnostic', 'review', 'foundations', 'transfers', 'recovery', 'recovery-practice']);
const storageKey = 'nihongoai.study-focus';

function storedFocus() {
  try {
    return sessionStorage.getItem(storageKey) === '1';
  } catch {
    return false;
  }
}

function rememberFocus(enabled) {
  try {
    if (enabled) sessionStorage.setItem(storageKey, '1');
    else sessionStorage.removeItem(storageKey);
  } catch {
    // Focus still works while this tab is open if the browser blocks storage.
  }
}

export function mountStudyFocus(main) {
  const controls = document.createElement('div');
  controls.className = 'study-focus-controls';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button outline study-focus-button';
  const status = document.createElement('span');
  status.className = 'sr-only';
  status.setAttribute('role', 'status');
  controls.append(button, status);

  let enabled = storedFocus();
  let studyPage = false;

  function show() {
    document.body.toggleAttribute('data-study-focus', enabled && studyPage);
    button.textContent = enabled ? 'Выйти из режима фокуса' : 'Включить режим фокуса';
  }

  function setFocus(value) {
    if (value === enabled) return;
    enabled = value;
    rememberFocus(enabled);
    show();
    status.textContent = enabled ? 'Режим фокуса включён.' : 'Режим фокуса выключен.';
  }

  button.addEventListener('click', () => setFocus(!enabled));
  document.addEventListener('keydown', event => {
    if (!enabled || !studyPage || event.key !== 'Escape' || event.defaultPrevented || event.isComposing ||
        document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]:not([hidden])')) return;
    event.preventDefault();
    setFocus(false);
  });

  return {
    sync(page) {
      studyPage = studyPages.has(page);
      if (!studyPage) {
        setFocus(false);
        controls.remove();
      } else if (controls.parentElement !== main) {
        main.prepend(controls);
      }
      show();
    },
  };
}
